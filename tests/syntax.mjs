// 逐个 import 每个模块，验证语法与导出完整性
const files = [
  '../src/core/config.js',
  '../src/core/log.js',
  '../src/core/http.js',
  '../src/core/listen.js',
  '../src/onebot/events.js',
  '../src/onebot/api.js',
  '../src/fish/fields.js',
  '../src/fish/say.js',
  '../src/index.js',
]

let bad = 0
for (const f of files) {
  try {
    const m = await import(f)
    const names = Object.keys(m).filter((k) => k !== 'default')
    console.log(`OK   ${f.replace('../', '')}  (${names.length} exports: ${names.slice(0, 8).join(', ')}${names.length > 8 ? '…' : ''})`)
  } catch (err) {
    bad++
    console.log(`FAIL ${f.replace('../', '')}`)
    console.log(`     ${err?.message ?? err}`)
  }
}

console.log(bad ? `\n${bad} 个模块有问题` : '\n全部模块可加载')
process.exit(bad ? 1 : 0)
