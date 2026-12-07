// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

/// @title MiniAMM — a constant-product market maker (Uniswap V2 idea) for ONE pair of tokens (STUDENT STARTER)
/// @notice x * y = k. Liquidity providers deposit both tokens and receive LP shares (this contract IS the LP token).
///         Traders swap one token for the other and pay a 0.3% fee that stays in the pool.
contract MiniAMM is ERC20, ReentrancyGuard {
    using SafeERC20 for IERC20;

    // ============================================================
    //  PROVIDED PART (identical to the student starter file)
    // ============================================================
    uint256 public constant MINIMUM_LIQUIDITY = 1000;   // shares locked forever at the first deposit
    address public constant DEAD = address(0xdEaD);     // where the locked shares live
    uint256 public constant FEE_NUMERATOR = 997;        // 0.3% fee  ->  trader keeps 997/1000 of the input
    uint256 public constant FEE_DENOMINATOR = 1000;

    IERC20 public immutable tokenA;
    IERC20 public immutable tokenB;
    uint256 public reserveA;    // the pool's INTERNAL accounting of tokenA (not balanceOf!)
    uint256 public reserveB;

    event LiquidityAdded(address indexed provider, uint256 amountA, uint256 amountB, uint256 shares);
    event LiquidityRemoved(address indexed provider, uint256 amountA, uint256 amountB, uint256 shares);
    event Swap(address indexed sender, address indexed tokenIn, uint256 amountIn, uint256 amountOut, address indexed to);

    constructor(IERC20 a, IERC20 b) ERC20("MiniAMM LP", "MLP") {
        require(address(a) != address(0) && address(b) != address(0), "zero token");
        require(address(a) != address(b), "identical tokens");
        tokenA = a;
        tokenB = b;
    }

    // ============================================================
    //  YOUR CODE STARTS HERE
    // ============================================================

    // ------------------------------------------------------------
    // STEP 1 — pure math (no state)
    // quote: how much of the OTHER token keeps the pool ratio.   amountIn * reserveOut / reserveIn
    //   reverts if amountIn == 0 or any reserve == 0.
    // getAmountOut: the Uniswap V2 formula with a 0.3% fee (use FEE_NUMERATOR / FEE_DENOMINATOR):
    //   inWithFee = amountIn * 997
    //   out = inWithFee * reserveOut / (reserveIn * 1000 + inWithFee)       (integer division, rounds down)
    //   reverts if amountIn == 0 or any reserve == 0.
    // ------------------------------------------------------------
    /// @notice Calculates the other token amount at the current reserve ratio.
    function quote(uint256 amountIn, uint256 reserveIn, uint256 reserveOut) public pure returns (uint256) {
        require(amountIn > 0, "zero input");
        require(reserveIn > 0 && reserveOut > 0, "zero reserve");
        return amountIn * reserveOut / reserveIn;
    }
    
    /// @notice Calculates the swap output after the 0.3% fee.
    function getAmountOut(uint256 amountIn, uint256 reserveIn, uint256 reserveOut) public pure returns (uint256) {
        require(amountIn > 0, "zero input");
        require(reserveIn > 0 && reserveOut > 0, "zero reserve");

        uint256 inWithFee = amountIn * FEE_NUMERATOR;
        return inWithFee * reserveOut / (reserveIn * FEE_DENOMINATOR + inWithFee);
    }

    // ------------------------------------------------------------
    // STEP 2 — add liquidity (caller must `approve` both tokens first)
    // Both desired amounts must be > 0.
    // FIRST deposit (totalSupply() == 0): used = desired amounts,
    //     shares = sqrt(usedA * usedB)   (use Math.sqrt)   -> must be > MINIMUM_LIQUIDITY,
    //     mint MINIMUM_LIQUIDITY of them to DEAD (locked forever) and the REST to the caller.
    // NEXT deposits: keep the pool ratio. Take the amountADesired and compute
    //     optimalB = quote(amountADesired, reserveA, reserveB).
    //     If optimalB <= amountBDesired: used = (amountADesired, optimalB)
    //     else: optimalA = quote(amountBDesired, reserveB, reserveA); used = (optimalA, amountBDesired)
    //     shares = min( usedA * totalSupply / reserveA , usedB * totalSupply / reserveB )
    // Always: shares > 0 and shares >= minShares. Pull ONLY the used amounts (safeTransferFrom),
    // mint the shares, reserveA += usedA, reserveB += usedB, emit LiquidityAdded.
    // ------------------------------------------------------------
    /// @notice Deposits both tokens into the pool and mints LP shares.
function addLiquidity(
    uint256 amountADesired,
    uint256 amountBDesired,
    uint256 minShares
) external nonReentrant returns (uint256 usedA, uint256 usedB, uint256 shares) {
    require(amountADesired > 0 && amountBDesired > 0, "zero amount");

    uint256 supply = totalSupply();

    if (supply == 0) {
        usedA = amountADesired;
        usedB = amountBDesired;

        uint256 initialShares = Math.sqrt(usedA * usedB);
        require(initialShares > MINIMUM_LIQUIDITY, "initial deposit too small");
        shares = initialShares - MINIMUM_LIQUIDITY;
    } else {
        uint256 optimalB = quote(amountADesired, reserveA, reserveB);

        if (optimalB <= amountBDesired) {
            usedA = amountADesired;
            usedB = optimalB;
        } else {
            usedA = quote(amountBDesired, reserveB, reserveA);
            usedB = amountBDesired;
        }

        uint256 sharesFromA = usedA * supply / reserveA;
        uint256 sharesFromB = usedB * supply / reserveB;
        shares = Math.min(sharesFromA, sharesFromB);
    }

    require(shares > 0 && shares >= minShares, "insufficient shares");

    tokenA.safeTransferFrom(msg.sender, address(this), usedA);
    tokenB.safeTransferFrom(msg.sender, address(this), usedB);

    if (supply == 0) {
        _mint(DEAD, MINIMUM_LIQUIDITY);
    }
    _mint(msg.sender, shares);

    reserveA += usedA;
    reserveB += usedB;

    emit LiquidityAdded(msg.sender, usedA, usedB, shares);
}

    // ------------------------------------------------------------
    // STEP 3 — remove liquidity
    // amountA = shares * reserveA / totalSupply,  amountB = shares * reserveB / totalSupply   (round down)
    // Revert if shares == 0, if any amount rounds to 0, or if amountA < minAmountA / amountB < minAmountB.
    // Burn the caller's shares (_burn), reduce reserves, send tokens to the caller, emit LiquidityRemoved.
    // ------------------------------------------------------------
        /// @notice Burns LP shares and returns the caller's portion of both reserves.
    function removeLiquidity(
        uint256 shares,
        uint256 minAmountA,
        uint256 minAmountB
    ) external nonReentrant returns (uint256 amountA, uint256 amountB) {
        require(shares > 0 && shares <= balanceOf(msg.sender), "invalid shares");

        uint256 supply = totalSupply();
        amountA = shares * reserveA / supply;
        amountB = shares * reserveB / supply;

        require(amountA > 0 && amountB > 0, "zero output");
        require(amountA >= minAmountA && amountB >= minAmountB, "below minimum");

        _burn(msg.sender, shares);
        reserveA -= amountA;
        reserveB -= amountB;

        tokenA.safeTransfer(msg.sender, amountA);
        tokenB.safeTransfer(msg.sender, amountB);

        emit LiquidityRemoved(msg.sender, amountA, amountB, shares);
    }

    /// @notice Swaps an exact input amount for the other token.
    function swap(
        IERC20 tokenIn,
        uint256 amountIn,
        uint256 minAmountOut,
        address to
    ) external nonReentrant returns (uint256 amountOut) {
        bool isTokenA = tokenIn == tokenA;
        require(isTokenA || tokenIn == tokenB, "invalid token");
        require(to != address(0), "zero recipient");

        (uint256 reserveIn, uint256 reserveOut) = isTokenA
            ? (reserveA, reserveB)
            : (reserveB, reserveA);

        amountOut = getAmountOut(amountIn, reserveIn, reserveOut);
        require(amountOut > 0 && amountOut >= minAmountOut, "insufficient output");

        tokenIn.safeTransferFrom(msg.sender, address(this), amountIn);

        if (isTokenA) {
            reserveA += amountIn;
            reserveB -= amountOut;
            tokenB.safeTransfer(to, amountOut);
        } else {
            reserveB += amountIn;
            reserveA -= amountOut;
            tokenA.safeTransfer(to, amountOut);
        }

        emit Swap(msg.sender, address(tokenIn), amountIn, amountOut, to);
    }

    /// @notice Calculates the input required for the requested output amount.
    function getAmountIn(
        uint256 amountOut,
        uint256 reserveIn,
        uint256 reserveOut
    ) public pure returns (uint256) {
        require(amountOut > 0 && amountOut < reserveOut, "invalid output");
        require(reserveIn > 0, "zero reserve");

        uint256 numerator = reserveIn * amountOut * FEE_DENOMINATOR;
        uint256 denominator = (reserveOut - amountOut) * FEE_NUMERATOR;
        return numerator / denominator + 1;
    }

    /// @notice Updates the recorded reserves to match the current token balances.
    function sync() external nonReentrant {
        reserveA = tokenA.balanceOf(address(this));
        reserveB = tokenB.balanceOf(address(this));
    }

    /// @notice Sends balances in excess of the recorded reserves to the recipient.
    function skim(address to) external nonReentrant {
        require(to != address(0), "zero recipient");

        uint256 excessA = tokenA.balanceOf(address(this)) - reserveA;
        uint256 excessB = tokenB.balanceOf(address(this)) - reserveB;

        if (excessA > 0) {
            tokenA.safeTransfer(to, excessA);
        }
        if (excessB > 0) {
            tokenB.safeTransfer(to, excessB);
        }
    }
}