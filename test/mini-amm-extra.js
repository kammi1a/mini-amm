const assert = require("node:assert/strict");
const { ethers } = require("hardhat");

describe("MiniAMM additional checks", function () {
  let user, tokenA, tokenB, addressA, addressB, pool, poolAddress;

  beforeEach(async function () {
    [user] = await ethers.getSigners();
    tokenA = await ethers.deployContract("TestToken", ["Token A", "TKA"]);
    tokenB = await ethers.deployContract("TestToken", ["Token B", "TKB"]);
    addressA = await tokenA.getAddress();
    addressB = await tokenB.getAddress();
    pool = await ethers.deployContract("MiniAMM", [addressA, addressB]);
    poolAddress = await pool.getAddress();

    await (await tokenA.approve(poolAddress, ethers.MaxUint256)).wait();
    await (await tokenB.approve(poolAddress, ethers.MaxUint256)).wait();
    await (await pool.addLiquidity(1_000_000n, 4_000_000n, 0n)).wait();
  });

  for (const [input, reserveIn, reserveOut, expected] of [
    [100n, 1000n, 1000n, 90n],
    [1n, 1000n, 1000n, 0n],
    [1000n, 1000n, 1000n, 499n],
    [100_000n, 1_000_000n, 4_000_000n, 362_644n],
  ]) {
    it(`calculates output ${expected} for input ${input}`, async function () {
      assert.equal(await pool.getAmountOut(input, reserveIn, reserveOut), expected);
    });
  }

  it("quotes the deposit ratio", async function () {
    assert.equal(await pool.quote(100n, 1_000_000n, 4_000_000n), 400n);
  });

  it("locks 1000 shares on the first deposit", async function () {
    assert.equal(await pool.balanceOf(await pool.DEAD()), 1000n);
    assert.equal(await pool.totalSupply(), 2_000_000n);
  });

  it("mints shares for a proportional second deposit", async function () {
    await (await pool.addLiquidity(100_000n, 400_000n, 200_000n)).wait();
    assert.equal(await pool.totalSupply(), 2_200_000n);
    assert.equal(await pool.balanceOf(user.address), 2_199_000n);
  });

  it("leaves excess tokens with the depositor", async function () {
    const before = await tokenB.balanceOf(user.address);
    await (await pool.addLiquidity(100_000n, 500_000n, 0n)).wait();

    assert.equal(before - await tokenB.balanceOf(user.address), 400_000n);
    assert.equal(await pool.reserveB(), 4_400_000n);
  });

  it("returns both tokens to the last provider and keeps locked liquidity", async function () {
    const beforeA = await tokenA.balanceOf(user.address);
    const beforeB = await tokenB.balanceOf(user.address);
    const shares = await pool.balanceOf(user.address);

    await (await pool.removeLiquidity(shares, 999_500n, 3_998_000n)).wait();

    assert.equal((await tokenA.balanceOf(user.address)) - beforeA, 999_500n);
    assert.equal((await tokenB.balanceOf(user.address)) - beforeB, 3_998_000n);
    assert.equal(await pool.totalSupply(), 1000n);
    assert.equal(await pool.reserveA(), 500n);
    assert.equal(await pool.reserveB(), 2000n);
  });

  it("swaps B for A", async function () {
    const before = await tokenA.balanceOf(user.address);
    await (await pool.swap(addressB, 400_000n, 90_661n, user.address)).wait();
    assert.equal((await tokenA.balanceOf(user.address)) - before, 90_661n);
  });

  it("rejects a swap below minAmountOut", async function () {
    await assert.rejects(
      async () => {
        await (await pool.swap(addressA, 100_000n, 362_645n, user.address)).wait();
      },
      /insufficient output/
    );
    assert.equal(await pool.reserveA(), 1_000_000n);
    assert.equal(await pool.reserveB(), 4_000_000n);
  });

  function* sampleAmounts() {
    let seed = 42n;
    while (true) {
      seed = (1664525n * seed + 1013904223n) % 4294967296n;
      yield seed;
    }
  }

  it("keeps reserveA times reserveB from decreasing after each swap", async function () {
    const samples = sampleAmounts();
    let previous = (await pool.reserveA()) * (await pool.reserveB());

    for (let i = 0; i < 40; i++) {
      const input = i % 2 === 0 ? addressA : addressB;
      const amount = 100n + samples.next().value % 10_000n;
      await (await pool.swap(input, amount, 1n, user.address)).wait();

      const current = (await pool.reserveA()) * (await pool.reserveB());
      assert.ok(current >= previous, `product decreased after swap ${i + 1}`);
      previous = current;
    }
  });

  it("returns less than reserveOut across 100 generated inputs", async function () {
    const samples = sampleAmounts();

    for (let i = 0; i < 100; i++) {
      const amount = 1n + samples.next().value;
      const reserveIn = 1n + samples.next().value;
      const reserveOut = 1n + samples.next().value;
      const output = await pool.getAmountOut(amount, reserveIn, reserveOut);
      assert.ok(output < reserveOut);
    }
  });

  it("keeps recorded reserves unchanged after a direct token transfer", async function () {
    await (await tokenA.transfer(poolAddress, 5000n)).wait();

    assert.equal(await tokenA.balanceOf(poolAddress), 1_005_000n);
    assert.equal(await pool.reserveA(), 1_000_000n);
  });
});
