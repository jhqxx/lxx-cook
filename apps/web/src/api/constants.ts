/** 默认 Mock 基地址；仅在没有 VITE_API_BASE 时使用。 */
export const DEFAULT_API_BASE = 'https://m1.apifoxmock.com/m1/9099631-0-8976443'

/**
 * 开发代理路径。Mock 服务在浏览器请求时会返回重复的
 * Access-Control-Allow-Origin 头，浏览器按 CORS 规范拒绝；
 * pnpm dev 通过同源代理转发，避免这个服务端缺陷。
 */
export const DEFAULT_PROXY_PATH = '/mock-api'
