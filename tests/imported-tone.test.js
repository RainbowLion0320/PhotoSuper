import test from 'node:test'
import assert from 'node:assert/strict'
import '../cli/engine.js'
import { applyOperation, createDocument, openDocument, renderDocument, saveDocument } from '../core/document.js'
import { makeColorTransform, processTransform } from '../core/tone.js'
import { processCodec } from '../core/process-pixels.js'
import { profileOf } from '../core/color-profile.js'
import { verifySaved } from '../core/audit.js'

test('Lab brightness honors the lightness-only flag for both curves without changing unflagged documents', () => {
  for(const depth of [8,16]) for (const useLegacy of [false,true]) {
    const d=createDocument(45,31,'#306998',{mode:'Lab',depth})
    const id=applyOperation(d,{op:'adjustment',kind:'brightness/contrast',
      settings:{brightness:25,contrast:30,useLegacy,labColorOnly:true}})
    const loaded=verifySaved(d,saveDocument(d))
    const a=loaded.layers.find(l=>l.id===id).adjustment
    assert.equal(a.labColorOnly,true)
    assert.equal(a.useLegacy,useLegacy)
    const codec=processCodec(loaded)
    const result = adjusted => {
      const out=[]
      processTransform(adjusted,loaded,codec)(out,.43,.34,.57,1)
      return out.slice(0,3)
    }
    const light=result(a), all=result({...a,labColorOnly:false})
    assert.equal(light[0],all[0])
    assert.notEqual(light[0],.43)
    assert.deepEqual(light.slice(1),[.34,.57])
    assert.notDeepEqual(light.slice(1),all.slice(1))
    applyOperation(loaded,{op:'adjustment',id,kind:a.type,settings:{brightness:5}})
    assert.equal(openDocument(saveDocument(loaded)).layers.find(l=>l.id===id).adjustment.labColorOnly,true)
  }
})

test('grayscale exposure identifies the alternative dot gain only when a merged image supports it', () => {
  for(const depth of [8,16]) {
    const gray = {mode:'Grayscale',depth}
    const settings = {exposure:.8,offset:-.02,gamma:1.2}
    const a = {type:'exposure',...settings}
    const channel = doc => {
      const p=[]
      makeColorTransform(a,doc)(p,114/255,114/255,114/255)
      return Math.round(255*p[0])
    }
    assert.equal(channel(gray),173)
    assert.equal(channel({...gray,grayExposureGain:20}),166)
    assert.equal(channel(gray),173)
    const tagged = {...gray,profile:profileOf('sgray')}
    assert.equal(channel(tagged),channel({...tagged,grayExposureGain:20}))
    for(const gain of [15,20]) {
      const d=createDocument(67,56,'#727272',gray)
      d.grayExposureGain=gain
      const id=applyOperation(d,{op:'adjustment',kind:'exposure',settings})
      const bytes=saveDocument(d), after=verifySaved(d,bytes)
      assert.equal(after.grayExposureGain??15,gain)
      assert.deepEqual(Buffer.from(saveDocument(after)),Buffer.from(bytes))
      const color=c=>c.getContext('2d').getImageData(20,20,1,1).data[0]
      assert.equal(color(renderDocument({...after,recompose:true})),color(after.composite))
      applyOperation(after,{op:'set',id,name:'EV'})
      assert.equal(openDocument(saveDocument(after)).grayExposureGain??15,gain)
    }
  }
})
