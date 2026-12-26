// Both the reader and the property tests use these pure functions.
const YomuModel = (() => {
  const day = 86400000
  const weights = { more: 42, less: -48, star: 23, off: -14, highlight: 12, saved: 12, wiki: 16 }
  const levels = ['inherit','star','highlight','off']
  function resolve(score, enabled, manual = 'inherit') {
    if (manual !== 'inherit' && levels.includes(manual)) return manual
    return !enabled ? 'off' : score >= 80 ? 'star' : score >= 55 ? 'highlight' : 'off'
  }
  function decide(article, state, now) {
    const reasons = []
    for (const event of state.history) {
      const age = Math.max(0, (now - event.at) / day)
      if (age > 180 || !(event.kind in weights)) continue
      if (article.id === event.id && !['more', 'less'].includes(event.kind)) continue
      const sameTopic = article.topic === event.topic
      const similar = sameTopic ? 1 : article.source === event.source ? .35 : 0
      if (!similar) continue
      const contribution = weights[event.kind] * similar * 2 ** (-age / state.days)
      reasons.push({ ...event, basis: sameTopic ? article.topic : article.source, contribution })
    }
    reasons.sort((a,b) => Math.abs(b.contribution)-Math.abs(a.contribution) || b.at-a.at)
    const score = Math.min(100, Math.max(0, Math.round(30 + reasons.reduce((s,e)=>s+e.contribution,0))))
    const manual = state.settings[article.id] || 'inherit'
    return { score, manual, level:resolve(score,state.enabled,manual), reasons }
  }
  // Replacing an action never counts repeated taps as independent evidence.
  function change(state, item, action, value, now) {
    let history = state.history.filter(e => e.at >= now - 180*day && (e.id !== item.id || e.action !== action))
    const settings = { ...state.settings }
    if (action === 'manual') {
      if (!levels.includes(value)) throw Error('invalid override')
      if (value === 'inherit') delete settings[item.id]
      else settings[item.id] = value
    }
    if (value && Object.hasOwn(weights,value)) history.push({ ...item, at:now, action, kind:value })
    return { ...state, history, settings }
  }
  function accepts(level, filter) {
    return filter === 'all' || (filter === 'stars' && level === 'star') ||
      (filter === 'picks' && (level === 'star' || level === 'highlight'))
  }
  // Closed upper bound. A real edition uses committed sequence numbers on the VPS.
  function inWindow(time, times, index) {
    return time <= times[index] && (index === 0 || time > times[index-1])
  }
  function select(items, rule, times, index) {
    const ids = new Set()
    return items.filter(item => {
      if (!accepts(item.level,rule.filter) || ids.has(item.id)) return false
      if (rule.mode === 'edition' && !inWindow(item.time,times,index)) return false
      ids.add(item.id)
      return true
    })
  }
  function payload(id, title, mode, items) {
    if (items.length < 1 || items.length > 100 || (mode === 'instant' && items.length !== 1))
      throw Error('invalid event size')
    return {id, type:mode === 'instant' ? 'article.selected' : 'edition.ready', title,
      articles:items.map(a => ({id:a.id,title:a.title,source:a.source,url:a.url,
        starred:a.level === 'star',highlighted:a.level === 'highlight'}))}
  }
  return { decide,resolve,change,accepts,inWindow,select,payload,day }
})()
if (typeof module !== 'undefined') module.exports=YomuModel
