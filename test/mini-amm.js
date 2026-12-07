const assert = require("node:assert/strict");
const { ethers } = require("hardhat");

describe("MiniAMM", function () {
  it("accepts the first deposit and swaps A for B", async function () {
    const [user] = await ethers.getSigners();
    const tokenA = await ethers.deployContract("TestToken", ["Token A", "TKA"]);
    const tokenB = await ethers.deployContract("TestToken", ["Token B", "TKB"]);
    const addressA = await tokenA.getAddress();
    const addressB = await tokenB.getAddress();
    const pool = await ethers.deployContract("MiniAMM", [addressA, addressB]);
    await pool.waitForDeployment();
    const poolAddress = await pool.getAddress();

    await (await tokenA.approve(poolAddress, 1_100_000n)).wait();
    await (await tokenB.approve(poolAddress, 4_000_000n)).wait();
    await (await pool.addLiquidity(1_000_000n, 4_000_000n, 1_999_000n)).wait();

    assert.equal(await pool.balanceOf(user.address), 1_999_000n);

    const balanceBefore = await tokenB.balanceOf(user.address);
    await (await pool.swap(addressA, 100_000n, 362_644n, user.address)).wait();

    assert.equal((await tokenB.balanceOf(user.address)) - balanceBefore, 362_644n);
    assert.equal(await pool.reserveA(), 1_100_000n);
    assert.equal(await pool.reserveB(), 3_637_356n);
  });
});
