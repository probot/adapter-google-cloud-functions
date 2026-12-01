export default app => {
  app.auth = () => Promise.resolve({})
  app.on('issues', (...args) => globalThis.fixtureSpy(...args))
}
