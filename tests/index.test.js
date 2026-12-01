import { createHmac } from 'node:crypto'
import { jest } from '@jest/globals'

describe('adapter-google-cloud-functions', () => {
  const originalSecret = process.env.WEBHOOK_SECRET
  let spy, handler, response, request, adapter

  const app = async app => {
    app.auth = () => Promise.resolve({})
    app.on('issues', spy)
  }

  beforeEach(async () => {
    jest.resetModules()
    process.env.WEBHOOK_SECRET = 'test-secret'
    adapter = await import('../index.js')
    response = { status: jest.fn().mockReturnThis(), send: jest.fn() }
    spy = jest.fn()
    handler = adapter.createCloudFunction(app, { probot: adapter.createProbot() })
    const rawBody = Buffer.from('{\n  "installation": { "id": 1 },\n  "issue": { "title": "Hello \\u2603" }\n}\n')
    request = {
      body: JSON.parse(rawBody.toString('utf8')),
      rawBody,
      get (string) {
        return this[string.toLowerCase()]
      },
      'x-github-event': 'issues',
      'x-github-delivery': '123',
      'x-hub-signature-256': `sha256=${createHmac('sha256', process.env.WEBHOOK_SECRET).update(rawBody).digest('hex')}`
    }
  })

  afterAll(() => {
    if (originalSecret === undefined) {
      delete process.env.WEBHOOK_SECRET
    } else {
      process.env.WEBHOOK_SECRET = originalSecret
    }
  })

  it('rejects GET /probot without webhook headers instead of serving a homepage', async () => {
    request = { method: 'GET', path: '/probot', get: () => undefined }
    await handler(request, response)
    expect(response.status).toHaveBeenCalledWith(400)
    expect(response.send).toHaveBeenCalledWith({
      error: 'Missing required headers: X-GitHub-Delivery, X-GitHub-Event, X-Hub-Signature-256'
    })
    expect(spy).not.toHaveBeenCalled()
  })

  it('verifies the raw payload without reserializing the parsed body', async () => {
    await handler(request, response)
    expect(response.status).toHaveBeenCalledWith(200)
    expect(response.send).toHaveBeenCalledWith({ ok: true })
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0][0].payload).toEqual(request.body)
  })

  it('dispatches the verified raw payload rather than the parsed body', async () => {
    const payload = JSON.parse(request.rawBody.toString('utf8'))
    request.body = { installation: { id: 2 } }

    await handler(request, response)
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0][0].payload).toEqual(payload)
  })

  it('loads the app only once across requests', async () => {
    const probot = adapter.createProbot()
    const load = jest.spyOn(probot, 'load')
    handler = adapter.createCloudFunction(app, { probot })

    await handler(request, response)
    await handler(request, response)
    expect(load).toHaveBeenCalledTimes(1)
    expect(spy).toHaveBeenCalledTimes(2)
  })

  it.each(['missing', 'sha1-only'])('returns HTTP 400 for a delivery with a %s X-Hub-Signature-256 header', async kind => {
    delete request['x-hub-signature-256']
    if (kind === 'sha1-only') {
      request['x-hub-signature'] = `sha1=${createHmac('sha1', process.env.WEBHOOK_SECRET).update(request.rawBody).digest('hex')}`
    }

    await handler(request, response)
    expect(spy).not.toHaveBeenCalled()
    expect(response.status).toHaveBeenCalledWith(400)
    expect(response.send).toHaveBeenCalledWith({ error: 'Missing required headers: X-Hub-Signature-256' })
  })

  it.each(['invalid', 'tampered', 'invalid-json'])('returns HTTP 400 for a delivery with an %s signature or payload', async kind => {
    if (kind === 'invalid') {
      request['x-hub-signature-256'] = `sha256=${createHmac('sha256', 'wrong-secret').update(request.rawBody).digest('hex')}`
    } else if (kind === 'invalid-json') {
      request.rawBody = Buffer.from('{')
      request['x-hub-signature-256'] = `sha256=${createHmac('sha256', process.env.WEBHOOK_SECRET).update(request.rawBody).digest('hex')}`
    } else {
      request.rawBody = Buffer.from('{"installation":{"id":2}}')
    }

    await handler(request, response)
    expect(spy).not.toHaveBeenCalled()
    expect(response.status).toHaveBeenCalledWith(400)
    expect(response.send).toHaveBeenCalledWith({ error: 'Webhook processing failed' })
  })

  it('returns HTTP 500 when an app handler fails', async () => {
    spy.mockRejectedValueOnce(new Error('Handler failed'))
    await handler(request, response)
    expect(spy).toHaveBeenCalledTimes(1)
    expect(response.status).toHaveBeenCalledWith(500)
    expect(response.send).toHaveBeenCalledWith({ error: 'Webhook processing failed' })
  })

  it('returns HTTP 500 when an app handler fails with an error carrying status 400', async () => {
    spy.mockRejectedValueOnce(Object.assign(new Error('Bad request to GitHub API'), { status: 400 }))
    await handler(request, response)
    expect(spy).toHaveBeenCalledTimes(1)
    expect(response.status).toHaveBeenCalledWith(500)
    expect(response.send).toHaveBeenCalledWith({ error: 'Webhook processing failed' })
  })

  it('returns HTTP 500 when the app fails to load', async () => {
    handler = adapter.createCloudFunction(() => { throw new Error('Load failed') }, { probot: adapter.createProbot() })
    await handler(request, response)
    expect(response.status).toHaveBeenCalledWith(500)
    expect(response.send).toHaveBeenCalledWith({ error: 'Webhook processing failed' })
  })

  it('does not retry a failed app load on subsequent requests', async () => {
    const probot = adapter.createProbot()
    const load = jest.fn()
      .mockRejectedValueOnce(new Error('Load failed'))
      .mockImplementationOnce(app)
    handler = adapter.createCloudFunction(load, { probot })

    await Promise.all([handler(request, response), handler(request, response)])
    expect(load).toHaveBeenCalledTimes(1)
    expect(response.status.mock.calls).toEqual([[500], [500]])
    expect(spy).not.toHaveBeenCalled()

    await handler(request, response)
    expect(load).toHaveBeenCalledTimes(1)
    expect(response.status.mock.calls).toEqual([[500], [500], [500]])
    expect(response.send).toHaveBeenCalledTimes(3)
    expect(spy).not.toHaveBeenCalled()
  })

  it('rejects missing headers without logging the request', async () => {
    const errorLog = jest.spyOn(console, 'error').mockImplementation(() => {})
    delete request['x-github-event']
    delete request['x-github-delivery']
    try {
      await handler(request, response)
      expect(spy).not.toHaveBeenCalled()
      expect(response.status).toHaveBeenCalledWith(400)
      expect(response.send).toHaveBeenCalledWith({ error: 'Missing required headers: X-GitHub-Delivery, X-GitHub-Event' })
      expect(errorLog).not.toHaveBeenCalled()
    } finally {
      errorLog.mockRestore()
    }
  })

  describe('deprecated serverless()', () => {
    it('handles a delivery', async () => {
      await adapter.serverless(app)(request, response)
      expect(spy).toHaveBeenCalledTimes(1)
      expect(response.status).toHaveBeenCalledWith(200)
      expect(response.send).toHaveBeenCalledWith({ ok: true })
    })

    it('returns HTTP 500 and retries initialization after an app fails to load', async () => {
      const load = jest.fn()
        .mockRejectedValueOnce(new Error('Load failed'))
        .mockImplementationOnce(app)
      const handler = adapter.serverless(load)

      await handler(request, response)
      expect(response.status).toHaveBeenLastCalledWith(500)
      expect(response.send).toHaveBeenLastCalledWith({ error: 'Webhook processing failed' })

      await handler(request, response)
      expect(load).toHaveBeenCalledTimes(2)
      expect(spy).toHaveBeenCalledTimes(1)
      expect(response.status).toHaveBeenLastCalledWith(200)
    })

    it('loads an app function from a module path', async () => {
      globalThis.fixtureSpy = jest.fn()
      try {
        await adapter.serverless('./tests/fixtures/app.js')(request, response)
        expect(globalThis.fixtureSpy).toHaveBeenCalledTimes(1)
        expect(response.status).toHaveBeenCalledWith(200)
        expect(response.send).toHaveBeenCalledWith({ ok: true })
      } finally {
        delete globalThis.fixtureSpy
      }
    })
  })
})
