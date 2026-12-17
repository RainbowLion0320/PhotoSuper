// Use only with a new directory of synthetic files from tests/smart-convert.js.
(function () {
  if (app.documents.length) throw Error('Close all open documents before testing.');
  var root = Folder.selectDialog('选择 PhotoSuper 智能对象转换测试目录');
  if (!root) return;
  var d = null,
    child = null,
    prev = app.displayDialogs,
    log = ['Photoshop ' + app.version],
    refs = 0,
    count = 0,
    edits = 0;
  var controls =
    'plain mask maskfx feather disabled maskalpha hidden-mask external-mask shadow stroke glow multifx half transparent hidden clip text two grouptext vector shape-stroke group groupmask subhidden some s-hidden two-clipped all-hidden bleed off empty padded levels adjusted rgb16 rgb32 gray8 gray16 gray32 cmyk8 cmyk16 lab8 lab16'.split(
      ' '
    );
  var multi = ' two some s-hidden two-clipped all-hidden adjusted ';
  if (!new File(root.fullName + '/cases.json').exists) throw Error('Missing synthetic test manifest');
  function folder(name, fresh) {
    var dir = new Folder(root.fullName + '/' + name);
    if (fresh ? dir.exists || !dir.create() : !dir.exists) throw Error('Check ' + name + ' folder');
    return dir;
  }
  var src = folder('source'),
    input = folder('input');
  var nativeDir = folder('reference', true),
    recomposed = folder('recomposed', true),
    returned = folder('returned', true);
  function file(dir, name) {
    return new File(dir.fullName + '/' + name + '.psd');
  }
  function openFile(dir, name) {
    if (d || app.documents.length) throw Error('Unexpected open documents');
    var f = file(dir, name);
    if (!f.exists) throw Error('Missing ' + name);
    d = app.open(f);
  }
  function finish() {
    if (child && app.documents.length === 2 && app.activeDocument.id === child.id)
      child.close(SaveOptions.DONOTSAVECHANGES);
    child = null;
    if (d && app.documents.length === 1 && app.activeDocument.id === d.id) d.close(SaveOptions.DONOTSAVECHANGES);
    d = null;
  }
  function keep(dir, name) {
    var f = file(dir, name),
      opts = new PhotoshopSaveOptions();
    if (f.exists || !d || d.id !== app.activeDocument.id) throw Error('Unsafe destination');
    opts.layers = opts.alphaChannels = opts.embedColorProfile = true;
    d.saveAs(f, opts, true, Extension.LOWERCASE);
  }
  var S = stringIDToTypeID;
  function choose(layer, add) {
    var a = new ActionDescriptor(),
      r = new ActionReference();
    r.putIdentifier(S('layer'), layer.id);
    a.putReference(S('null'), r);
    if (add) a.putEnumerated(S('selectionModifier'), S('selectionModifierType'), S('addToSelection'));
    a.putBoolean(S('makeVisible'), false);
    executeAction(S('select'), a, DialogModes.NO);
  }
  function toSmart() {
    executeAction(S('newPlacedLayer'), undefined, DialogModes.NO);
  }
  function reference(name) {
    openFile(src, name);
    if (multi.indexOf(' ' + name + ' ') >= 0) {
      choose(d.layers[1], false);
      choose(d.layers[0], true);
    } else choose(d.layers[0], false);
    toSmart();
    if (d.activeLayer.kind !== LayerKind.SMARTOBJECT) throw Error('Native conversion failed');
    keep(nativeDir, name);
    refs++;
    finish();
  }
  function inside() {
    choose(d.layers[0], false);
    if (d.activeLayer.kind !== LayerKind.SMARTOBJECT) throw Error('Missing smart layer');
    var ref = new ActionReference();
    ref.putEnumerated(S('layer'), S('ordinal'), S('targetEnum'));
    var obj = executeActionGet(ref).getObjectValue(S('smartObject'));
    if (obj.hasKey(S('linked')) && obj.getBoolean(S('linked'))) throw Error('Unexpected linked object');
    if (!/\.psb$/i.test(obj.getString(S('fileReference')))) throw Error('Expected an embedded PSB');
    executeAction(S('placedLayerEditContents'), new ActionDescriptor(), DialogModes.NO);
    if (app.documents.length !== 2 || app.activeDocument.id === d.id) throw Error('Expected a second document');
    child = app.activeDocument;
    var l = child.layers[0];
    if (l.name === 'Card' && l.layers[0].name === 'Headline') l = l.layers[0];
    return l;
  }
  function test(name) {
    openFile(input, name);
    var base = d.layers[0],
      visible = base.visible;
    base.visible = !visible;
    base.visible = visible;
    keep(recomposed, name);
    var l = inside(),
      type = l.name === 'Headline';
    if (type) {
      if (l.textItem.contents !== 'FIELD') throw Error('Missing headline');
      l.textItem.contents = 'PINE';
    } else {
      // The opacity command is disabled on a hidden Photoshop layer.
      if (!l.visible) l.visible = true;
      l.opacity = 64;
    }
    child.save();
    child.close(SaveOptions.DONOTSAVECHANGES);
    child = null;
    keep(returned, name);
    finish();
    openFile(returned, name);
    l = inside();
    if (type) {
      if (l.textItem.contents !== 'PINE') throw Error('Lost content');
      l.textItem.contents = 'LEAF';
      edits++;
    } else {
      if (Math.abs(l.opacity - 64) > 1) throw Error('Lost opacity');
      l.opacity = 36;
    }
    finish();
    count++;
  }
  try {
    app.displayDialogs = DialogModes.NO;
    for (var i = 0; i < controls.length; i++) {
      var name = controls[i];
      try {
        reference(name);
        test(name);
      } catch (e) {
        log.push(name + ' ' + e.message.slice(0, 130) + ' @' + e.line);
      } finally {
        finish();
      }
      if (app.documents.length) throw Error('Unexpected document was left open');
    }
  } finally {
    app.displayDialogs = prev;
  }
  log.push('Native ' + refs + ' returned ' + count + ' text ' + edits);
  alert(log.join('\n'));
})();
