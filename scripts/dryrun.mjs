/**
 * dryrun.mjs —— 不装进 DSH，单独跑一次插件，看它能不能正常工作
 *
 * 用法：node scripts/dryrun.mjs
 *   Ctrl+C 结束
 */

process.env.DSH_HOME = process.env.DSH_HOME || '<DSH 家目录>'

const mod = await import('../src/index.js')

// 假的 ctx：只要 logger 和 effect，别的都不给（我们本来就不需要）
const ctx = {
  get: () => undefined,
  effect: (fn) => { /* 不注册回收，Ctrl+C 结束 */ },
  logger: { info() {}, warn() {}, error() {} },
}

console.log('启动插件（不装进 DSH）...\n')
mod.apply(ctx)

// 20 秒后自动退出，方便看输出
setTimeout(() => {
  console.log('\n（20 秒到，退出）')
  process.exit(0)
}, 20000)
