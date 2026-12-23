export function navigateTo(next: string) {
  const url = new URL(next, location.href)
  if (url.origin !== location.origin) {
    location.assign(url.href)
    return
  }
  if (`${url.pathname}${url.search}` === `${location.pathname}${location.search}`) return
  history.pushState(null, '', `${url.pathname}${url.search}`)
  dispatchEvent(new PopStateEvent('popstate'))
}
