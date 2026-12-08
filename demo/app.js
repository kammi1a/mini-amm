const connect = document.querySelector("#connect");
const deposit = document.querySelector("#deposit");
const swap = document.querySelector("#swap");
const withdraw = document.querySelector("#withdraw");
const status = document.querySelector("#status");

const tokenAbi = [
  "function balanceOf(address) view returns (uint256)",
  "function approve(address,uint256) returns (bool)",
];

const poolAbi = [
  "function reserveA() view returns (uint256)",
  "function reserveB() view returns (uint256)",
  "function balanceOf(address) view returns (uint256)",
  "function addLiquidity(uint256,uint256,uint256) returns (uint256,uint256,uint256)",
  "function removeLiquidity(uint256,uint256,uint256) returns (uint256,uint256)",
  "function getAmountOut(uint256,uint256,uint256) pure returns (uint256)",
  "function swap(address,uint256,uint256,address) returns (uint256)",
];

const format = (value) => value.toLocaleString("ru-RU");
let session;

async function refresh() {
  const { signer, tokenA, tokenB, pool } = session;
  const [a, b, lp, reserveA, reserveB] = await Promise.all([
    tokenA.balanceOf(signer.address),
    tokenB.balanceOf(signer.address),
    pool.balanceOf(signer.address),
    pool.reserveA(),
    pool.reserveB(),
  ]);

  document.querySelector("#wallet").textContent =
    `В кошельке: ${format(a)} A · ${format(b)} B · ${format(lp)} LP-долей`;
  document.querySelector("#reserves").textContent =
    `В пуле: ${format(reserveA)} A · ${format(reserveB)} B`;

  return { canSwap: reserveA > 0n && reserveB > 0n, canWithdraw: lp > 0n };
}

async function run(action) {
  connect.disabled = deposit.disabled = swap.disabled = withdraw.disabled = true;
  status.dataset.error = "false";

  try {
    await action();
  } catch (error) {
    status.dataset.error = "true";
    status.textContent = error.shortMessage || error.message;
  } finally {
    connect.disabled = false;
    if (session) {
      try {
        const { canSwap, canWithdraw } = await refresh();
        swap.disabled = !canSwap;
        withdraw.disabled = !canWithdraw;
        deposit.disabled = false;
      } catch {
        status.dataset.error = "true";
        status.textContent = "Проверь, что Hardhat запущен, и подключи кошелёк снова.";
        session = undefined;
      }
    }
  }
}

connect.onclick = () => run(async () => {
  session = undefined;
  if (!window.ethereum) throw new Error("Открой страницу в Chrome с MetaMask.");

  const response = await fetch("./contracts.json", { cache: "no-store" });
  if (!response.ok) throw new Error("Сначала запусти скрипт развёртывания.");
  const addresses = await response.json();

  const provider = new ethers.BrowserProvider(window.ethereum);
  await provider.send("eth_requestAccounts", []);
  if ((await provider.getNetwork()).chainId !== 31337n) {
    throw new Error("Выбери в MetaMask сеть Hardhat Local с ID 31337.");
  }

  const signer = await provider.getSigner();
  if (signer.address.toLowerCase() !== addresses.account.toLowerCase()) {
    throw new Error(`Выбери тестовый аккаунт ${addresses.account}.`);
  }
  if (await provider.getCode(addresses.pool) === "0x") {
    throw new Error("Снова разверни контракт и обнови страницу.");
  }

  session = {
    signer, addresses,
    tokenA: new ethers.Contract(addresses.tokenA, tokenAbi, signer),
    tokenB: new ethers.Contract(addresses.tokenB, tokenAbi, signer),
    pool: new ethers.Contract(addresses.pool, poolAbi, signer),
  };

  document.querySelector("#account").textContent = signer.address;
  status.textContent = "Кошелёк подключён.";
});

deposit.onclick = () => run(async () => {
  const { addresses, tokenA, tokenB, pool } = session;
  const amountA = 1_000_000n;
  const amountB = 4_000_000n;

  status.textContent = "Подтверди разрешение на перевод токена A.";
  await (await tokenA.approve(addresses.pool, amountA)).wait();
  status.textContent = "Подтверди разрешение на перевод токена B.";
  await (await tokenB.approve(addresses.pool, amountB)).wait();
  status.textContent = "Подтверди взнос в пул.";
  const [, , shares] = await pool.addLiquidity.staticCall(amountA, amountB, 0n);
  await (await pool.addLiquidity(amountA, amountB, shares)).wait();
  status.textContent = "Взнос принят. LP-доли появились в балансе.";
});

swap.onclick = () => run(async () => {
  const { signer, addresses, tokenA, tokenB, pool } = session;
  const amount = 100_000n;
  const [reserveA, reserveB] = await Promise.all([pool.reserveA(), pool.reserveB()]);
  const expected = await pool.getAmountOut(amount, reserveA, reserveB);
  if (expected === 0n) throw new Error("Сумма обмена слишком мала.");

  const balanceBefore = await tokenB.balanceOf(signer.address);
  status.textContent = `Ожидается ${format(expected)} B. Подтверди разрешение на перевод A.`;
  await (await tokenA.approve(addresses.pool, amount)).wait();
  status.textContent = "Подтверди обмен в MetaMask.";
  await (await pool.swap(addresses.tokenA, amount, expected, signer.address)).wait();

  const received = (await tokenB.balanceOf(signer.address)) - balanceBefore;
  status.textContent = `Обмен завершён. Получено ${format(received)} B.`;
});

withdraw.onclick = () => run(async () => {
  const { signer, pool } = session;
  const shares = await pool.balanceOf(signer.address);
  if (shares === 0n) throw new Error("У тебя пока нет LP-долей.");

  const [amountA, amountB] = await pool.removeLiquidity.staticCall(shares, 0n, 0n);
  status.textContent =
    `Подтверди вывод ${format(amountA)} A и ${format(amountB)} B в MetaMask.`;
  await (await pool.removeLiquidity(shares, amountA, amountB)).wait();
  status.textContent =
    `Ликвидность выведена. Получено ${format(amountA)} A и ${format(amountB)} B.`;
});

window.ethereum?.on("accountsChanged", () => location.reload());
window.ethereum?.on("chainChanged", () => location.reload());
