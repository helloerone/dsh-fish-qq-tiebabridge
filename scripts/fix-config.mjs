import { readFileSync, writeFileSync } from 'node:fs'
import { normalize, DEFAULTS } from '../src/core/config.js'

const P = '<DSH 家目录>\\fish-qq-bridge-config.json'
const raw = JSON.parse(readFileSync(P, 'utf8'))

raw.enabled = true
raw.fishPort = 1                 // 实测可用：node:http 不受 undici 的 bad port 限制
raw.groups = raw.groups || {}
raw.groups.allow = ['1000000001'] // <群名>
raw.asr = raw.asr || {}
raw.asr.apiKey = 'sk-kfwtuaisvvzjfflwaqmauxpalcxlzctrkvddhmgkrsjgbdph'
raw.asr.model = 'FunAudioLLM/SenseVoiceSmall'

const next = normalize(raw)
writeFileSync(P, JSON.stringify(next, null, 2), 'utf8')

console.log('=== 已写入 ===')
console.log('enabled      :', next.enabled)
console.log('fishPort     :', next.fishPort)
console.log('groups.allow :', next.groups.allow.join(', '))
console.log('asr.apiKey   :', next.asr.apiKey ? next.asr.apiKey.slice(0, 10) + '…' : '(空)')
console.log('asr.model    :', next.asr.model)
console.log('onebotWs     :', next.onebotWs)
console.log('ownerQQ      :', next.ownerQQ)
console.log('selfQQ       :', next.selfQQ)
