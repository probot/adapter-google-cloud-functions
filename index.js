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
  const appLoaded = probot.load(app)
  // Report eager load failures on requests, not as unhandled rejections.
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
