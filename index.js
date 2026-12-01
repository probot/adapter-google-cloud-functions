import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createProbot } from 'probot'
import { template } from './views/probot.js'

/** @type {Promise<import("probot").Probot> | undefined} */
let probotPromise

const resolveAppFunction = async appFnId => {
  const appFnPath = createRequire(join(process.cwd(), 'noop.js')).resolve(appFnId)
  const { default: mod } = await import(pathToFileURL(appFnPath).href)
  // mod.default is set by transpiled TypeScript/CommonJS modules
  return mod && mod.__esModule && mod.default ? mod.default : mod
}

const loadProbot = async appFn => {
  const probot = createProbot({
    overrides: {
      appId: process.env.APP_ID,
      secret: process.env.WEBHOOK_SECRET
    }
  })

  if (typeof appFn === 'string') {
    appFn = await resolveAppFunction(appFn)
  }

  await probot.load(appFn)

  return probot
}

export const serverless = appFn => {
  return async (request, response) => {
    // 🤖 A friendly homepage if there isn't a payload
    if (request.method === 'GET' && request.path === '/probot') {
      return response.send({
        statusCode: 200,
        headers: { 'Content-Type': 'text/html' },
        body: template
      })
    }

    // Otherwise let's listen handle the payload
    probotPromise = probotPromise || loadProbot(appFn).catch(err => {
      probotPromise = undefined
      throw err
    })
    const probot = await probotPromise

    // Determine incoming webhook event type
    const name = request.get('x-github-event') || request.get('X-GitHub-Event')
    const id = request.get('x-github-delivery') || request.get('X-GitHub-Delivery')

    // Do the thing
    console.log(`Received event ${name}${request.body.action ? ('.' + request.body.action) : ''}`)
    if (name) {
      try {
        await probot.webhooks.verifyAndReceive({
          name,
          id,
          signature: request.get('x-hub-signature-256'),
          payload: request.rawBody.toString('utf8')
        })
        response.send({
          statusCode: 200,
          body: JSON.stringify({ message: 'Executed' })
        })
      } catch (err) {
        console.error(err)
        response.send({
          statusCode: 500,
          body: JSON.stringify({ message: err })
        })
      }
    } else {
      console.error(request)
      response.sendStatus(400)
    }
  }
}
