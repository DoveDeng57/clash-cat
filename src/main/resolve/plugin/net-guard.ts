import { lookup as dnsLookup, type LookupAddress } from 'dns'
import type { LookupFunction } from 'net'
import { CPX_GUARD_REFUSED, codedError } from './errors'
import { isPrivateIp } from '../../utils/url'

export { isForbiddenHost, isPrivateIp } from '../../utils/url'

export type ResolveAll = (hostname: string) => Promise<LookupAddress[]>

const defaultResolveAll: ResolveAll = (hostname) =>
  new Promise((resolve, reject) => {
    dnsLookup(hostname, { all: true }, (err, addresses) => {
      if (err) reject(err)
      else resolve(addresses)
    })
  })

// 解析全部地址；无地址 → ENOTFOUND 类错误；任一地址为私网 → CPX_GUARD_REFUSED（终态）。
// guarded lookup 与 §1.4 的代理路由预检共用同一套判定。
export async function resolveAllPublicOrThrow(
  hostname: string,
  resolveAll: ResolveAll = defaultResolveAll
): Promise<LookupAddress[]> {
  const addrs = await resolveAll(hostname)
  if (!addrs || addrs.length === 0) {
    throw codedError('No addresses resolved', 'ENOTFOUND', 'pre-send')
  }
  const bad = addrs.find((a) => isPrivateIp(a.address))
  if (bad) {
    throw codedError(
      `Refusing to connect to non-public address: ${bad.address}`,
      CPX_GUARD_REFUSED,
      'pre-send'
    )
  }
  return addrs
}

// 返回一个 Node 风格 lookup：先解析全部地址，全部为公网才放行，并把连接钉到已校验地址，挡 DNS rebinding。
// 必须尊重 options.all：Node 的 autoSelectFamily（Happy Eyeballs，现代 Node/Electron 默认开启）会用
// { all: true } 调用 lookup 并期望回调返回 LookupAddress[]；此时若只回单个地址，Node 抛
// ERR_INVALID_IP_ADDRESS（"Invalid IP address: undefined"），双栈/多 A 记录的网关主机会直接连不上。
export function createGuardedLookup(resolveAll: ResolveAll = defaultResolveAll): LookupFunction {
  return ((hostname, options, callback) => {
    const opts = (typeof options === 'function' ? {} : options) as { all?: boolean }
    const cb = (typeof options === 'function' ? options : callback) as (
      err: NodeJS.ErrnoException | null,
      address: string | LookupAddress[],
      family?: number
    ) => void
    resolveAllPublicOrThrow(hostname, resolveAll)
      .then((addrs) => {
        if (opts.all) cb(null, addrs)
        else cb(null, addrs[0].address, addrs[0].family)
      })
      .catch((e: NodeJS.ErrnoException) => cb(e, '', 0))
  }) as LookupFunction
}
