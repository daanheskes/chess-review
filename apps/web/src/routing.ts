export function routeLocation() {
  if (location.hash.startsWith('#/')) {
    const hash = location.hash.slice(1)
    const question = hash.indexOf('?')
    return question < 0
      ? { pathname: hash, search: '' }
      : { pathname: hash.slice(0, question), search: hash.slice(question) }
  }
  return { pathname: location.pathname, search: location.search }
}

export function navigateTo(next: string) {
  const url = new URL(next, location.href)
  if (url.origin !== location.origin) {
    location.assign(url.href)
    return
  }
  const target = `${url.pathname}${url.search}`
  if (target === `${location.pathname}${location.search}`) {
    dispatchEvent(new PopStateEvent('popstate'))
    return
  }
  history.pushState(null, '', target)
  dispatchEvent(new PopStateEvent('popstate'))
}
