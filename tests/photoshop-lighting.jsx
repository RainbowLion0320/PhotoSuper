// Only use with the synthetic directory created by lighting-fixture.js.
// Change a live style and verify it again in the saved native file.
(function () {
  if (app.documents.length) throw Error('Close open documents before the test.');
  var root = Folder.selectDialog('选择 lighting-fixture.js 生成的测试目录');
  if (!root) return;
  var from = new Folder(root.fullName + '/input');
  var to = new Folder(root.fullName + '/returned');
  var nativeDir = new Folder(root.fullName + '/native');
  if (!from.exists || !new File(from.fullName + '/cases.json').exists ||
      to.exists || nativeDir.exists || !to.create() || !nativeDir.create())
    throw Error('Check the source and destination directories.');
  var files = from.getFiles(function (file) {
    return file instanceof File &&
      /^(edge-)?light-(innerglow|outerglow|gradientoverlay|stroke)-(8|16|32)-[0-9]+\.ps[db]$/.test(file.name);
  });
  var s = stringIDToTypeID, log = ['Photoshop ' + app.version], count = 0;
  var prev = app.displayDialogs;
  var effects = {innerglow:'innerGlow', outerglow:'outerGlow', gradientoverlay:'gradientFill', stroke:'frameFX'};
  function live(file, change) {
    var key = effects[file.name.replace(/^(edge-)?light-/, '').split('-')[0]];
    var ref = new ActionReference();
    ref.putEnumerated(s('layer'), s('ordinal'), s('targetEnum'));
    var fx = executeActionGet(ref).getObjectValue(s('layerEffects'));
    var single = fx.hasKey(s(key));
    var style = single ? fx.getObjectValue(s(key)) : fx.getList(s(key + 'Multi')).getObjectValue(0);
    if (!style.getBoolean(s('enabled'))) throw Error('Missing live ' + key);
    if (change) {
      style.putUnitDouble(s('opacity'), s('percentUnit'), 62);
      if (single) fx.putObject(s(key), s(key), style);
      else {
        var list = new ActionList();
        list.putObject(s(key), style);
        fx.putList(s(key + 'Multi'), list);
      }
      var prop = new ActionReference(), action = new ActionDescriptor();
      prop.putProperty(s('property'), s('layerEffects'));
      prop.putEnumerated(s('layer'), s('ordinal'), s('targetEnum'));
      action.putReference(s('null'), prop);
      action.putObject(s('to'), s('layerEffects'), fx);
      executeAction(s('set'), action, DialogModes.NO);
    } else if (Math.abs(style.getUnitDoubleValue(s('opacity')) - 62) > 0.001)
      throw Error('Changed opacity did not survive ' + key);
  }
  function store(doc, folder, file) {
    var opts = new PhotoshopSaveOptions();
    opts.layers = true;
    var target = new File(folder.fullName + '/' + file.name.replace(/\.psb$/, '.psd'));
    if (target.exists) throw Error('Output exists');
    doc.saveAs(target, opts, true, Extension.LOWERCASE);
    return target;
  }
  function openCase(file) {
    if (app.documents.length) throw Error('Photoshop is busy');
    return app.open(file);
  }
  function selectLight(doc) {
    if (doc.layers.length !== 2 || doc.layers[0].name !== 'Light') throw Error('Unexpected fixture');
    doc.activeLayer = doc.layers[0];
  }
  try {
    app.displayDialogs = DialogModes.NO;
    for (var j = 0; j < files.length; j++) {
      var f = files[j], d = null;
      try {
        d = openCase(f);
        selectLight(d);
        d.activeLayer.visible = false;
        d.activeLayer.visible = true;
        store(d, to, f);
        live(f, true);
        var result = store(d, nativeDir, f);
        d.close(SaveOptions.DONOTSAVECHANGES);
        d = null;
        d = openCase(result);
        selectLight(d);
        live(f, false);
        count++;
      } catch (e) {
        log.push(f.name + ' ERROR ' + e.message + '@' + e.line);
      } finally {
        if (d && app.documents.length && d.id === app.activeDocument.id) d.close(SaveOptions.DONOTSAVECHANGES);
      }
    }
    log.push('Done ' + count);
  } finally {
    app.displayDialogs = prev;
  }
  alert(log.join('\n'));
})();
