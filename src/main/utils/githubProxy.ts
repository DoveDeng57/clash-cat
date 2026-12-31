import { parseUrl } from './url'

export const GITHUB_PROXIES = [
  'https://gh-proxy.org',
  'https://ghfast.top',
  'https://down.clashparty.org',
  'https://download.mihomo.party'
]

export function normalizeGithubProxy(proxyPref: string): string {
  const trimmed = proxyPref.trim()
  if (!trimmed || trimmed === 'auto' || trimmed === 'direct') return trimmed
  return parseUrl(trimmed, { protocols: ['https:'], allowPrivateHost: true }).toString()
}

export function buildProxiedUrl(proxy: string, githubUrl: string): string {
  const proxyUrl = new URL(normalizeGithubProxy(proxy))
  const basePath = proxyUrl.pathname.replace(/\/+$/, '')
  proxyUrl.pathname = `${basePath}/${githubUrl}`
  proxyUrl.search = ''
  proxyUrl.hash = ''
  return proxyUrl.toString()
}

export function buildGitHubDownloadUrls(githubUrl: string, proxyPref = ''): string[] {
  const normalized = normalizeGithubProxy(proxyPref)
  if (normalized === 'direct') return [githubUrl]
  if (normalized && normalized !== 'auto') return [buildProxiedUrl(normalized, githubUrl)]
  return [...GITHUB_PROXIES.map((p) => buildProxiedUrl(p, githubUrl)), githubUrl]
}
