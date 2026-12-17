// Session-only native save targets. They stay out of document snapshots,
// recovery data and exported files. Only an explicit save can grant one.
export function projectFiles(host) {
  const targets = new WeakMap()
  const forget = (result) => {
    if (result?.token) host.forgetProject(result.token).catch(() => {})
  }
  return {
    available: !!host?.saveProject,
    get: (tab) => targets.get(tab),
    close(tab) {
      forget(targets.get(tab))
      targets.delete(tab)
    },
    async write(tab, name, data, psb, pick, stillOpen, warnings) {
      const old = targets.get(tab)
      const reuse = !pick && old && old.psb === psb
      let result
      try {
        result = await host.saveProject(name, data, psb, reuse ? old.token : '')
      } catch (cause) {
        if (!reuse) throw cause
        throw Object.assign(Error(cause.message), { projectChanged: true, cause })
      }
      if (!result) return false
      if (!result.name || !result.token || result.psb !== psb) {
        forget(result)
        throw Error('未收到工作副本的保存结果，请检查文件。')
      }
      if (!stillOpen()) {
        forget(result)
        return false
      }
      if (old && old.token !== result.token) forget(old)
      targets.set(tab, { ...result, warnings })
      tab.name = result.name
      return true
    },
  }
}
