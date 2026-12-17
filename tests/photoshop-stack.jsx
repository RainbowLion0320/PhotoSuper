// Run after each stage of tests/stack-migration.js on the generated samples only.
(function () {
  if (app.documents.length) throw Error('Close open documents before the test.');
  var root = Folder.selectDialog('选择 PhotoSuper 生成的原生堆栈测试目录');
  if (!root) return;
  var first = !new Folder(root.fullName + '/source').exists;
  var from = new Folder(root.fullName + (first ? '/seed' : '/input'));
  var to = new Folder(root.fullName + (first ? '/source' : '/returned'));
  if (!from.exists || !new File(from.fullName + '/cases.json').exists || to.exists || !to.create())
    throw Error('Check the source and destination directories.');
  var files = from.getFiles('*.psd'),
    log = ['Photoshop ' + app.version],
    count = 0,
    d = null;
  var prev = app.displayDialogs,
    c = charIDToTypeID,
    s = stringIDToTypeID;
  var codes = ['entr', 'kurt', 'maxx', 'avrg', 'medn', 'minn', 'rang', 'skew', 'stdv', 'summ', 'vari'];
  function smartAll() {
    var pick = new ActionDescriptor(),
      ref = new ActionReference();
    ref.putEnumerated(c('Lyr '), c('Ordn'), c('Trgt'));
    pick.putReference(c('null'), ref);
    executeAction(s('selectAllLayers'), pick, DialogModes.NO);
    executeAction(s('newPlacedLayer'), new ActionDescriptor(), DialogModes.NO);
  }
  function mode(code) {
    if (code === 'none') {
      executeAction(s('imageStackConvertSmartObject'), new ActionDescriptor(), DialogModes.NO);
      return;
    }
    var a = new ActionDescriptor();
    a.putClass(s('imageStackPlugin'), c(code));
    a.putString(c('Nm  '), code);
    executeAction(s('applyImageStackPluginRenderer'), a, DialogModes.NO);
  }

  function save(name) {
    var opts = new PhotoshopSaveOptions();
    opts.layers = true;
    opts.embedColorProfile = true;
    var target = new File(to.fullName + '/' + name + '.psd');
    if (target.exists) throw Error('Output already exists');
    d.saveAs(target, opts, true, Extension.LOWERCASE);
    count++;
  }
  function rerender(code) {
    if (d.activeLayer.kind !== LayerKind.SMARTOBJECT) throw Error('Missing smart object');
    mode(code === 'maxx' ? 'avrg' : 'maxx');
    mode(code);
  }
  try {
    app.displayDialogs = DialogModes.NO;
    for (var j = 0; j < files.length; j++) {
      if (app.documents.length) throw Error('Photoshop is busy');
      var f = files[j],
        name = f.name.replace(/\.psd$/, '');
      d = null;
      if (!/^(?:(RGB|Grayscale|Lab|CMYK)(8|16|32)(-[a-z]{4})?|shared)\.psd$/.test(f.name))
        throw Error('Unexpected filename');
      try {
        d = app.open(f);
        if (first) {
          if (d.layers.length !== 8) throw Error('Missing sample');
          // Provide the separation profile explicitly so every machine
          // can reproduce the same RGB-to-plate transform on the return.
          if (d.mode === DocumentMode.CMYK) d.colorProfileType = ColorProfile.WORKING;
          smartAll();
          save(name + '-none');
          for (var i = 0; i < codes.length; i++) {
            mode(codes[i]);
            save(name + '-' + codes[i]);
          }
          if (name === 'RGB8') {
            mode('avrg');
            d.activeLayer = d.activeLayer.duplicate();
            mode('maxx');
            save('shared');
          }
        } else {
          if (name === 'shared') {
            if (d.layers.length !== 2) throw Error('Expected two instances');
            d.activeLayer = d.layers[0];
            rerender('medn');
            d.activeLayer = d.layers[1];
            rerender('avrg');
          } else {
            if (d.layers.length !== 1) throw Error('Expected one instance');
            rerender(name.split('-')[1]);
          }
          save(name);
        }
      } catch (e) {
        log.push(f.name + ' ERROR ' + e.message + '@' + e.line);
      } finally {
        if (d && app.documents.length && app.activeDocument.id === d.id) d.close(SaveOptions.DONOTSAVECHANGES);
      }
    }
    log.push('Done ' + count);
  } finally {
    app.displayDialogs = prev;
  }
  alert(log.join('\n'));
})();
