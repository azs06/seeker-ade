/** Remove proxy settings from the test process, so requests to local fixture servers connect directly. */
for (const name of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY']) {
  Reflect.deleteProperty(process.env, name)
  Reflect.deleteProperty(process.env, name.toLowerCase())
}
