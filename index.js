import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createProbot } from 'probot'
import cloudFunction from './cloud-function.js'

export * from 'probot'

const sendLoadError = (err, response) => {
  console.error(err)
  return response.status(500).send({ error: 'Webhook processing failed' })
}

/**
 * @param {import('probot').ApplicationFunction} app
 * @param { { probot: import('probot').Probot } } options
 */
export function createCloudFunction (app, { probot }) {
  // load app once outside of the function to prevent double
  // event handlers in case of container reuse
  const appLoaded = probot.load(app)
  // failures are reported per request; avoid an unhandled rejection before the first one
  appLoaded.catch(() => {})

  return async (request, response) => {
    try {
      await appLoaded
    } catch (err) {
      return sendLoadError(err, response)
    }
    return cloudFunction(probot, request, response)
  }
}

const resolveAppFunction = async appFnId => {
  const appFnPath = createRequire(join(process.cwd(), 'noop.js')).resolve(appFnId)
  const { default: mod } = await import(pathToFileURL(appFnPath).href)
  // mod.default is set by transpiled TypeScript/CommonJS modules
  return mod && mod.__esModule && mod.default ? mod.default : mod
}

/**
 * @deprecated Use `createCloudFunction(app, { probot: createProbot() })` instead.
 * @param {import('probot').ApplicationFunction | string} appFn app function or module path
 */
export const serverless = appFn => {
  /** @type {Promise<import('probot').Probot> | undefined} */
  let probotPromise

  const loadProbot = async () => {
    const probot = createProbot()
    await probot.load(typeof appFn === 'string' ? await resolveAppFunction(appFn) : appFn)
    return probot
  }

  return async (request, response) => {
    let probot
    try {
      probotPromise = probotPromise || loadProbot().catch(err => {
        // allow the next request to retry initialization
        probotPromise = undefined
        throw err
      })
      probot = await probotPromise
    } catch (err) {
      return sendLoadError(err, response)
    }
    return cloudFunction(probot, request, response)
  }
}
