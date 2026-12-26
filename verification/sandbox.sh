#!/bin/sh
# Run only in a disposable Compose project. Never reset the live library.
set -eu
docker compose exec -T host node --input-type=module <<'JS'
import assert from 'node:assert/strict'
import {Collector} from './services/host/collector.ts'
import {Store} from './services/host/store.ts'
import {rendered} from './services/host/render.ts'
import {rules} from './services/host/engine.ts'
const db=new Store()
const url='https://example.org/'
const source='<html><body><script>document.body.innerHTML=[1,2,3].map(i=>"<article><a href=/"+i+">記事"+i+"</a></article>").join("")</script></body></html>'
const c=new Collector(db,async raw=>({url:raw,headers:{},status:200,bytes:Buffer.from(source)}),rendered)
const {links}=await c.discover(url,true)
assert.equal(links.length,3)
const s=await c.subscribe({url,render:true,examples:links.slice(0,2).map(l=>l.url)})
assert.equal((await c.refresh(s.id)).count,0)
assert.equal(db.all('articles').length,3)
assert.deepEqual(rules([{op:'next',low:1800}]),['1800'])
console.log('isolated browser, Blood, collector and SQLite OK')
JS
docker compose exec -T -w /app/services host node --input-type=module <verification/parity.mjs
