// Run with Node from the repository root. The host, parser, score engine and
// actual SwiftUI client run together. All input is synthetic and DB is in memory.
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { Store } from '../../../services/host/store.ts'
import { api } from '../../../services/host/api.ts'
import { Collector } from '../../../services/host/collector.ts'
import { mockTranslations } from '../../../verification/mock-translations.mjs'
import { listReading } from '../../../services/mcp/reading.ts'
import { code, issue, authorize } from '../../../services/host/auth.ts'
import assert from 'node:assert/strict'

delete process.env.FIREWORKS_API_KEY
delete process.env.VAMP_API_KEY
delete process.env.VAMP_API_KEY_FILE
delete process.env.OLLAMA_API_KEY
delete process.env.YOMU_BRIDGE_PROVIDERS
process.env.YOMU_MOCK = "1"
const db = new Store()
const feed = '<rss version="2.0"><channel><title>港の便り</title><item><guid>1</guid><link>/1</link><title>冬のフェリー時刻表</title><content>Morning ferries leave at seven.</content></item></channel></rss>'
const url = 'https://example.org/feed'
const collector = new Collector(db, async () => ({ url, status: 200, headers: {}, bytes: Buffer.from(feed) }))
await collector.subscribe({url})
const translations = mockTranslations(db)
const article = db.all('articles')[0]
db.put('issues', {
  id: 'synthetic-briefing',
  title: '朝のブリーフィング',
  at: Date.now(),
  summary: '朝のテスト概要',
  topics: [{
    kind: 'lead',
    title: '朝のテスト話題',
    summary: '朝のテスト話題の要約',
    articleIds: [article.id],
  }],
  generated: true,
  items: [{ articleId: article.id, revision: article.revision, title: article.title }],
})
const server = api(db, collector)
server.listen(0, '127.0.0.1')
await once(server,'listening')
const simctl = (...args) => execFileSync('xcrun',['simctl',...args],{ encoding:'utf8' }).trim()
const device = simctl('create','Yomu UI Test',process.env.YOMU_SIMULATOR ?? 'iPhone 17 Pro')
try {
  const child = spawn('xcodebuild', [
    '-quiet','-jobs','2','-project','apps/apple/Yomu.xcodeproj','-scheme','Yomu','-destination','platform=iOS Simulator,id='+device,
    '-derivedDataPath','apps/apple/.local/UITestBuild','-parallel-testing-enabled','NO','test'
  ], {
    env: { ...process.env, TEST_RUNNER_YOMU_TEST_SERVER:'http://127.0.0.1:'+server.address().port,
      TEST_RUNNER_YOMU_TEST_CODE: code(db).code }, stdio:'inherit'
  })
  const [exit] = await once(child,'exit')
  assert.equal(exit,0)
  assert.equal(db.all('articles')[0].saved,true)
  const token = issue(db, 'notes', 'mcp', ['articles']).token
  const saved = listReading(db, authorize(db, token, 'mcp'), { collection: 'saved_articles' })
  assert.deepEqual(saved.items.map(article => article.articleId), [db.all('articles')[0].id])
  console.log('Yomu iOS test passed')
} finally {
  clearInterval(translations)
  server.close()
  db.db.close()
  simctl('delete',device)
}
