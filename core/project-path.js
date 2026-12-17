// Extra names are input-only. The signature and the document version determine
// the actual format. Never carry a template extension into a save operation.
export const photoshopInputs = Object.freeze(['.psd', '.psb', '.psdt', '.pdd'])
export const photoshopPath = (name) => /\.(?:ps[db]|psdt|pdd)$/i.test(name)
export const photoshopAlias = (name) => /\.(?:psdt|pdd)$/i.test(name)
export const templatePath = (name) => /\.psdt$/i.test(name)
export function projectName(name, psb) {
  return name.replace(/\.[^.]+$/, '') + (psb ? '.psb' : '.psd')
}
