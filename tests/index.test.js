const { createHmac } = require('node:crypto')

describe('serverless-gcf', () => {
  const originalSecret = process.env.WEBHOOK_SECRET
  let spy, handler, response, request

  beforeEach(() => {
    jest.resetModules()
    process.env.WEBHOOK_SECRET = 'test-secret'
    const { serverless } = require('../index.js')
    response = { send: jest.fn(), sendStatus: jest.fn() }
    spy = jest.fn()
    handler = serverless(async app => {
      app.auth = () => Promise.resolve({})
      app.on('issues', spy)
    })
    const rawBody = Buffer.from('{\n  "installation": { "id": 1 },\n  "issue": { "title": "Hello \\u2603" }\n}\n')
    request = {
      body: JSON.parse(rawBody.toString('utf8')),
      rawBody,
      get (string) {
        return this[string]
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

  it('responds with the homepage', async () => {
    const request = { method: 'GET', path: '/probot' }
    await handler(request, response)
    expect(response.send).toHaveBeenCalled()
    expect(response.send.mock.calls[0][0]).toMatchSnapshot()
  })

  it('verifies the raw payload without reserializing the parsed body', async () => {
    await handler(request, response)
    expect(response.send).toHaveBeenCalledWith({
      statusCode: 200,
      body: JSON.stringify({ message: 'Executed' })
    })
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

  it.each(['invalid', 'missing', 'sha1-only', 'tampered'])('rejects a delivery with a %s signature or payload', async kind => {
    if (kind === 'invalid') {
      request['x-hub-signature-256'] = `sha256=${createHmac('sha256', 'wrong-secret').update(request.rawBody).digest('hex')}`
    } else if (kind === 'tampered') {
      request.rawBody = Buffer.from('{"installation":{"id":2}}')
    } else {
      delete request['x-hub-signature-256']
      if (kind === 'sha1-only') {
        request['x-hub-signature'] = `sha1=${createHmac('sha1', process.env.WEBHOOK_SECRET).update(request.rawBody).digest('hex')}`
      }
    }

    await handler(request, response)
    expect(spy).not.toHaveBeenCalled()
    expect(response.send).toHaveBeenCalledWith({
      statusCode: 500,
      body: expect.any(String)
    })
  })

  it('does nothing if there are missing headers', async () => {
    delete request['x-github-event']
    delete request['x-github-delivery']
    await handler(request, response)
    expect(response.send).not.toHaveBeenCalled()
    expect(spy).not.toHaveBeenCalled()
    expect(response.sendStatus).toHaveBeenCalledWith(400)
  })
})
