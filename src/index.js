/**
 * @module @mattduffy/koa-glp
 * @author Matthew Duffy <mattduffy@gmail.com>
 * @summary The entry point the Geneva Lake Piers app.
 * @file src/index.js
 */

import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import * as Koa from 'koa'
import serve from 'koa-static'
import Keygrip from 'keygrip'
import render from '@koa/ejs'
import * as dotenv from 'dotenv'
import { migrations } from '@mattduffy/koa-migrations'
import { Banner } from '@mattduffy/banner'
import { _log, _error } from './utils/logging.js'
import { geoIPCity } from './utils/geoip.js'
import * as mongoClient from './daos/impl/mongodb/mongo-client.js'
import { session, config } from './session-handler.js'
import {
  errors,
  townSetNames,
  flashMessage,
  getSessionUser,
  prepareRequest,
  checkServerJWKs,
  httpMethodOverride,
  tokenAuthMiddleware,
} from './middlewares.js'
import { apiV1 } from './routes/api_v1.js'
// import { activityV1 } from './routes/activity_stream.js'
import { wellKnown } from './routes/wellKnown.js'
import { account as Account } from './routes/account.js'
import { auth as Auth } from './routes/auth.js'
import { edit as Edit } from './routes/edit.js'
import { mapkit as Mapkit } from './routes/mapkit.js'
// import { main as Main } from './routes/main.js'
import { glp as Glp } from './routes/glp.js'
import { app as theApp } from './routes/app.js'
import { users as Users } from './routes/users.js'
import { seo as Seo } from './routes/seo.js'

const log = _log.extend('index')
const error = _error.extend('index')

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const appRoot = path.resolve(`${__dirname}/..`)
const appEnv = {}
const showDebug = process.env.NODE_ENV !== 'production'
dotenv.config({
  path: path.resolve(appRoot, 'config/app.env'),
  processEnv: appEnv,
  debug: showDebug,
})
const aiEnv = {}
dotenv.config({
  path: path.resolve(appRoot, 'config/ai.env'),
  processEnv: aiEnv,
})

const banner = new Banner({
  name: appEnv.SITE_NAME,
  local: appEnv.HOST,
  localPort: appEnv.PORT,
  public: appEnv.DOMAIN_NAME,
})
banner.print()

const key1 = appEnv.KEY1
const key2 = appEnv.KEY2
const key3 = appEnv.KEY3
const port = appEnv.PORT ?? 3333

export const app = new Koa.default()
app.keys = new Keygrip([key1, key2, key3])
app.env = appEnv.APP_ENV ?? 'development'
app.site = appEnv.SITE_NAME ?? 'Web site'
app.domain = appEnv.DOMAIN_NAME ?? 'website.com'
app.host = `${appEnv.HOST}:${port}` ?? `127.0.0.1:${port}`
app.origin = app.host
app.securityContact = appEnv.SECURITY_CONTACT ?? `security@${app.domain}`
app.securityExpires = (new Date(appEnv.SECURITY_EXPIRES)).toISOString()
  ?? (new Date((new Date()).setFullYear((new Date()).getFullYear() + 1))).toISOString()
app.securityGpg = appEnv.SECURITY_GPG ?? 'GPG public key missing.'
app.appEnv = appEnv

app.proxy = true
app.root = appRoot
app.templateName = 'genevalakepiers'
app.dirs = {
  archive: {
    archive: `${appRoot}/archive`,
  },
  cache: {
    pages: `${appRoot}/cached_pages`,
    models: `${appRoot}/${aiEnv.MODEL_CACHE_DIR}`,
  },
  config: `${appRoot}/config`,
  keys: `${appRoot}/keys`,
  public: {
    dir: `${appRoot}/public`,
    accounts: `${appRoot}/public/a`,
    css: `${appRoot}/public/c`,
    images: `${appRoot}/public/i`,
    scripts: `${appRoot}/public/j`,
  },
  private: {
    dir: `${appRoot}/private`,
    uploads: `${appRoot}/uploads`,
    accounts: `${appRoot}/private/a`,
  },
}
appEnv.UPLOADSDIR = app.dirs.private.uploads

async function aiSetup(ctx, next) {
  ctx.state.ai = {
    root: appRoot,
    model: aiEnv.EMBEDDING_MODEL,
    embeddingTask: aiEnv.EMBEDDING_TASK,
    vectorType: aiEnv.VECTOR_TYPE,
    vectorAlg: aiEnv.VECTOR_ALGORITHM,
    vectorDistanceMetric: aiEnv.VECTOR_DIST_METRIC,
    vectorDIM: aiEnv.VECTOR_DIM,
    modelCacheDir: aiEnv.MODEL_CACHE_DIR,
  }
  return next()
}
app.use(aiSetup)

const o = {
  db: path.resolve(`${app.root}/src`, 'daos/impl/mongodb/mongo-client.js'),
  db_name: mongoClient.dbname ?? appEnv.MONGODB_DBNAME ?? 'test',
}

let isHTTPS
log(`isHTTPS: ${isHTTPS}`)
app.use(async (ctx, next) => {
  log('isHTTPS: ', ctx.request.secure)
  if (!ctx.request.secure) {
    isHTTPS = false
    config.secure = false
  }
  // log(config)
  return next()
})
log(`isHTTPS: ${isHTTPS}`)
if (!isHTTPS) {
  // config.secure = false
  log('request is NOT secure.')
  log('session cookie stored in the clear.')
}
app.use(session(config, app))

if (app.env === 'development') {
  app.use(migrations(o, app))
}

render(app, {
  root: `${appRoot}/views/${app.templateName}`,
  layout: 'grid-template',
  viewExt: 'ejs',
  cache: false,
  debug: true,
  delimter: '%',
  async: true,
})

async function proxyCheck(ctx, next) {
  const logg = log.extend('proxyCheck')
  const err = error.extend('proxyCheck')
  if (ctx.request.get('x-nginx-proxy') === 'true') {
    logg('Koa app is running behind an nginx proxy.')
    // log(ctx.headers)
    logg(`Koa app is using ${ctx.protocol}`)
  } else {
    logg('Koa app is NOT running behind an nginx proxy.')
  }
  try {
    await next()
  } catch (e) {
    err(e)
    ctx.throw(500, 'Rethrown in proxyCheck middleware', e)
  }
}

async function openGraph(ctx, next) {
  const logg = log.extend('OpenGraph-Embed')
  // const err = error.extend('OpenGraph-Embed')
  const ogArray = []
  ogArray.push('<meta property="og:type" content="website">')
  ogArray.push('<meta property="og:site_name" content="Geneva Lake Piers">')
  ogArray.push('<meta property="og:title" content="The Piers of Geneva Lake">')
  ogArray.push(`<meta property="og:url" content="${ctx.request.href}${ctx.request.search}">`)
  ogArray.push(`<meta property="og:image" content="${ctx.state.origin}/i/ogEmbed-450x295.jpg">`)
  ogArray.push('<meta property="og:image:type" content="image/jpeg">')
  ogArray.push('<meta property="og:image:width" content="450">')
  ogArray.push('<meta property="og:image:height" content="295">')
  ogArray.push('<meta property="og:image:alt" content='
    + '"Aerial photo of the municipal piers in The City of Lake Geneva, Wisconsin.">')
  ogArray.push('<meta property="og:description" content='
    + '"Information and location of all the piers on Genava Lake.">')
  const twitArray = []
  twitArray.push('<meta name="twitter:card" content="summary_large_image">')
  twitArray.push('<meta property="twitter:domain" content="genevalakepiers.com">')
  twitArray.push('<meta property="twitter:url" content="'
    + `${ctx.request.href}${ctx.request.search}">`)
  twitArray.push('<meta name="twitter:image" content="'
    + `${ctx.state.origin}/i/ogEmbed-450x295.jpg">`)
  twitArray.push('<meta name="twitter:title" content="The Piers of Geneva Lake">')
  twitArray.push('<meta name="twitter:description" content='
    + '"Information and location of all the piers on Genava Lake.">')
  ctx.state.openGraph = ogArray.concat(twitArray).join('\n')
  logg(ctx.state.openGraph)
  await next()
}

async function permissions(ctx, next) {
  const logg = log.extend('Permissions')
  const err = error.extend('Permissions')
  let perms
  logg(ctx.state.origin)
  logg(ctx.request.hostname)
  if (/^192(\.\d{1,3})+/.test(ctx.request.hostname)) {
    perms = 'geolocation=(*)'
    logg(`Permissions-Policy: ${perms}`)
  } else {
    perms = `geolocation=("${ctx.state.origin}")`
  }
  ctx.set('Permissions-Policy', perms)
  try {
    await next()
  } catch (e) {
    err(e)
    ctx.throw(500, 'Rethrown in Permissions middleware', e)
  }
}

async function csp(ctx, next) {
  const logg = log.extend('CSP')
  const err = error.extend('CSP')
  // nonce assignment moved to the viewGlobals() middleware function.
  // ctx.app.nonce = crypto.randomBytes(16).toString('base64')
  const { nonce } = ctx.state
  /* eslint-disable max-len */
  const policy = 'base-uri \'none\'; '
    + 'default-src \'self\'; '
    + 'frame-ancestors \'none\'; '
    + 'object-src \'none\'; '
    + 'form-action \'self\'; '
    + `style-src 'self' ${ctx.request.protocol}://${ctx.app.domain} 'unsafe-inline' `
    + `'nonce-${nonce}'; `
    + `style-src-attr 'self' ${ctx.request.protocol}://${ctx.app.domain} 'unsafe-inline'; `
    + `style-src-elem 'self' ${ctx.request.protocol}://${ctx.app.domain} 'unsafe-inline'; `
    + `script-src 'unsafe-inline' 'self' ${ctx.request.protocol}://${ctx.app.domain} `
    + `'nonce-${nonce}'; `
    + `script-src-attr 'self' ${ctx.request.protocol}://${ctx.app.domain} 'nonce-${nonce}'; `
    + `script-src-elem 'self' ${ctx.request.protocol}://${ctx.app.domain} 'nonce-${nonce}'; `
    + `img-src 'self' data: blob: ${ctx.request.protocol}://${ctx.app.domain} *.apple-mapkit.com; `
    + `font-src 'self' ${ctx.request.protocol}://${ctx.app.domain}; `
    + `media-src 'self' data: ${ctx.request.protocol}://${ctx.app.domain}; `
    + 'frame-src \'self\' https://*.apple-mapkit.com; '
    + `child-src 'self' blob: ${ctx.request.protocol}://${ctx.app.domain}; `
    + `worker-src 'self' blob: ${ctx.request.protocol}://`
    + `${ctx.app.domain} https://*.apple-mapkit.com blob:; `
    + `manifest-src 'self' blob: ${ctx.request.protocol}://${ctx.app.domain}; `
    + `connect-src 'self' blob: ${ctx.request.protocol}://`
    + `${ctx.app.domain} https://plus.codes *.apple-mapkit.com *.geo.apple.com `
    + 'https://mw-ci1-mapkitjs.geo.apple.com; '
  /* eslint-enable max-len */
  ctx.set('Content-Security-Policy', policy)
  logg(`Content-Security-Policy: ${policy}`)
  try {
    await next()
  } catch (e) {
    err(e)
    ctx.throw(500, 'Rethrown in CSP middleware', e)
  }
}

async function cors(ctx, next) {
  const logg = log.extend('CORS')
  const err = error.extend('CORS')
  logg('Cors middleware checking headers.')
  ctx.set('Vary', 'Origin')
  ctx.set('Access-Control-Allow-Origin', `${ctx.request.protocol}://${ctx.app.domain}`)
  ctx.set('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept')
  ctx.set('Access-Control-Allow-Methods', 'POST, GET, PUT, DELETE, OPTIONS')
  try {
    await next()
  } catch (e) {
    err(e)
    ctx.throw(500, 'Rethrown in CORS middleware', e)
  }
}

// checking to see if mongodb client is working
async function isMongo(ctx, next) {
  const logg = log.extend('isMongo')
  const err = error.extend('isMongo')
  // const { client, ObjectId } = mongoClient
  // logg(mongoClient.uri)
  ctx.state.mongodb = mongoClient
  try {
    logg(mongoClient.uri)
    // logg(mongoClient.client)
    await next()
  } catch (e) {
    err(e)
    ctx.throw(500, 'Rethrown in mongodb setup.', e)
  }
}

async function viewGlobals(ctx, next) {
  const logg = log.extend('viewGlobals')
  logg(`ctx.host == ${ctx.host}`)
  if (/:\d{4,}$/.test(ctx.host)) {
    ctx.state.origin = `${ctx.request.protocol}://${ctx.host}`
    ctx.state.domain = `${ctx.request.protocol}://${ctx.host}`
  } else {
    // ctx.state.origin = `${ctx.request.protocol}://${ctx.app.domain}`
    ctx.state.origin = `${ctx.request.protocol}://${ctx.request.host}`
    ctx.state.domain = `${ctx.request.protocol}://${ctx.app.domain}`
  }
  logg('ctx.state.origin', ctx.state.origin)
  logg('ctx.state.domain', ctx.state.domain)
  ctx.state.nonce = crypto.randomBytes(16).toString('base64')
  ctx.state.siteName = ctx.app.site
  ctx.state.appName = ctx.app.site.toProperCase()
  ctx.state.pageDescription = 'The best way to find out about the piers on Geneva Lake.'
  ctx.state.stylesheets = []
  ctx.state.caching = false
  ctx.state.structuredData = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'website',
    name: 'Geneva Lake Piers',
    url: ctx.state.origin,
  }, null, 2)
  ctx.state.searchJwtAccess = appEnv.SEARCHJWTACCESS
  ctx.state.searchAccessToken = appEnv.SEARCHACCESSTOKEN
  await next()
}

async function logRequest(ctx, next) {
  const logg = log.extend('logRequest')
  const err = error.extend('logRequest')
  const logEntry = {}
  const geos = []
  try {
    /* eslint-disable-next-line */
    const ignore = ['favicon', 'c/.+\.css', 'j/*.js']
    /* eslint-disable-next-line */
    function find(x) {
      const re = new RegExp(x)
      return re.test(ctx.path)
    }
    if (ignore.find(find) === undefined) {
      const db = ctx.state.mongodb.client.db(ctx.state.mongodb.dbName)
      const mainLog = db.collection('mainLog')
      logEntry.remoteIps = ctx.request.ips
      if (geoIPCity && ctx.request.ips) {
        try {
          if (Array.isArray(ctx.request.ips) && ctx.request.ips.length > 0) {
            ctx.request.ips.forEach((ip, i) => {
              // Find IPv6 addresses with ::ffff prefix that is just masking an IPv4 address.
              const _ip = /^::ffff:(?<ip4>.*)$/.exec(ip)?.groups.ip4 ?? ip
              const city = geoIPCity.city(_ip)
              const geo = {}
              geo.ip = _ip
              geo.country = city?.country?.names?.en
              geo.city = city?.city?.names?.en
              geo.subdivision = city?.subdivisions?.[0]?.names?.en
              geo.zip = city?.postal?.code
              geo.coords = [city?.location?.latitude, city?.location?.longitude]
              logEntry[`geo_${i}`] = geo
              geos.push(geo)
              // logg('Request ip geo:     %O', geo)
            })
          } else {
            const city = geoIPCity.city(ctx.request.ip)
            const geo = {}
            // Find IPv6 addresses with ::ffff prefix that is just masking an IPv4 address.
            geo.ip = /^::ffff:(?<ip4>.*)$/.exec(ctx.request.ip)?.groups.ip4 ?? ctx.request.ip
            geo.country = city?.country?.names?.en
            geo.city = city?.city?.names?.en
            geo.subdivision = city?.subdivisions?.[0]?.names?.en
            geo.zip = city?.postal?.code
            geo.coords = [city?.location?.latitude, city?.location?.longitude]
            logEntry.geo = geo
            geos.push(geo)
            // logg('Request ip geo:     %O', geo)
          }
        } catch (e) {
          err('logEntry error: ', e.message)
        }
      } else {
        logg(`failed to log ip geo for ${ctx.request.ips}`)
      }
      logEntry.date = new Date()
      logEntry.method = ctx.method
      logEntry.url = ctx.request.href
      logEntry.httpVersion = `${ctx.req.httpVersionMajor}.${ctx.req.httpVersionMinor}`
      logEntry.referer = ctx.request.headers?.referer
      logEntry.userAgent = ctx.request.headers['user-agent']
      ctx.state.logEntry = {
        ip: (geos.length > 0 && geos[0]?.ip) ? geos[0].ip : ctx.request.ip,
        geos,
      }
      await mainLog.insertOne(logEntry)
    }
    const remoteIps = (logEntry?.geos && logEntry.geos.length > 0)
      ? logEntry.geos[0].ip
      : ctx.request.ips
    logg('geos:                %O', geos)
    logg(`Request href:        ${ctx.request.href}`)
    logg(`Request remote ips:  ${remoteIps}`)
    logg(`Request remote ip:   ${ctx.request.ip}`)
    logg('Request user-agent:  %O', ctx.request.headers['user-agent'])
    logg('Request querystring: %O', ctx.request.query)
    await next()
  } catch (e) {
    err(e)
    ctx.throw(500, 'Rethrown in logRequest middleware.')
  }
}

app.use(isMongo)
app.use(logRequest)
app.use(banner.use())
app.use(viewGlobals)
app.use(openGraph)
app.use(errors)
app.use(httpMethodOverride())
app.use(getSessionUser)
app.use(townSetNames)
app.use(flashMessage({}, app))
app.use(prepareRequest())
app.use(tokenAuthMiddleware())
app.use(checkServerJWKs)
app.use(proxyCheck)
app.use(permissions)
app.use(csp)
app.use(cors)
app.use(serve(app.dirs.public.dir))
app.use(theApp.routes())
app.use(Auth.routes())
app.use(Mapkit.routes())
app.use(Account.routes())
app.use(Glp.routes())
app.use(Edit.routes())
app.use(Users.routes())
app.use(wellKnown.routes())
app.use(Seo.routes())
// app.use(activityV1.routes())
app.use(apiV1.routes())

app.on('error', async (err, ctx) => {
  error('***********************************')
  error(ctx)
  error('\n')
  error(err)
  error('***********************************')
})

app.listen(port)
