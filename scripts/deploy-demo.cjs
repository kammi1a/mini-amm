const { ethers } = require("hardhat");
const { writeFile } = require("node:fs/promises");

async function main() {
  const [account] = await ethers.getSigners();

  const tokenA = await ethers.deployContract("TestToken", ["Demo Token A", "DTA"]);
  const tokenB = await ethers.deployContract("TestToken", ["Demo Token B", "DTB"]);
  await Promise.all([tokenA.waitForDeployment(), tokenB.waitForDeployment()]);

  const addressA = await tokenA.getAddress();
  const addressB = await tokenB.getAddress();
  const pool = await ethers.deployContract("MiniAMM", [addressA, addressB]);
  await pool.waitForDeployment();

  const contracts = {
    account: account.address,
    tokenA: addressA,
    tokenB: addressB,
    pool: await pool.getAddress(),
  };

  await writeFile("demo/contracts.json", JSON.stringify(contracts, null, 2));
  console.log("Demo account:", contracts.account);
  console.log("MiniAMM:", contracts.pool);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
