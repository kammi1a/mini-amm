# MiniAMM

MiniAMM is a Solidity implementation of a constant-product exchange for one
ERC-20 token pair. Users can deposit liquidity, receive LP shares, withdraw
their share of the reserves, and swap tokens in either direction. The 0.3%
swap fee stays in the pool.

Unlike Uniswap V2, this project has a single pool and omits the factory,
router, flash swaps, and price oracle.

## Run locally

```bash
npm ci
npx hardhat compile
npx hardhat test
```

The 15 tests cover swap quotes, deposits, withdrawals, both swap directions,
slippage protection, and the constant-product invariant.

## Swap formula

Let `x` be the input reserve, `y` the output reserve, `dx` the input amount,
and `dy` the output amount.

```text
x * y = k
effectiveInput = dx * 997 / 1000
(x + effectiveInput) * (y - dy) = x * y
dy = y - (x * y) / (x + effectiveInput)
dy = effectiveInput * y / (x + effectiveInput)
amountOut = (dx * 997 * y) / (x * 1000 + dx * 997)
```

Solidity rounds the final division down. The full input is added to the
reserve, so the fee remains in the pool.

## Trade size and execution price

Each example starts with 1,000 A and 1,000 B. The chart shows the average
execution price in B received per A spent. Larger trades receive less B per A.

```mermaid
xychart-beta
    title "Average execution price decreases with trade size"
    x-axis "Input amount in A" [100, 250, 500, 1000]
    y-axis "B received per A" 0 --> 1
    bar [0.90, 0.796, 0.664, 0.499]
```

## Security and limitations

- Slippage: minimum output and share parameters revert operations when the
  result falls below the user's threshold.
- Reentrancy: state-changing pool functions use `nonReentrant`, and reserves
  are updated before outbound token transfers.
- Share inflation: the first deposit permanently locks 1,000 LP share units.
- Direct donations leave recorded reserves unchanged until `sync` is called.
  The `skim` function can transfer excess balances without changing reserves.
- Fee-on-transfer and rebasing tokens are unsupported. `minAmountOut` limits
  the output a user will accept during a swap, including during sandwich attacks.

