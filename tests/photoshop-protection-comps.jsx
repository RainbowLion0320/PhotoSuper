// Use only the synthetic output of protection-comps.js.
// Switching a native comp re-reads smart pixels even on an unmodified document.
(function () {
  if (app.documents.length) throw Error('Close open documents before the test.');
  var root = Folder.selectDialog('选择 protection-comps.js 生成的测试目录');
  if (!root) return;
  var from = new Folder(root.fullName + '/input');
  var to = new Folder(root.fullName + '/returned');
  if (!from.exists || !new File(from.fullName + '/cases.json').exists || to.exists || !to.create())
    throw Error('Check the source and destination directories.');
  var files = from.getFiles(function (file) {
    return file instanceof File && /^versions-(grayscale|cmyk|lab|rgb)(8|16|32)\.ps[db]$/.test(file.name);
  });
  var log = ['Photoshop ' + app.version], prev = app.displayDialogs, count = 0, d = null;
  function load(f) {
    if (app.documents.length) throw Error('Photoshop is busy');
    d = app.open(f);
    if (d.layers.length !== 2 || d.layers[1].kind !== LayerKind.SMARTOBJECT || d.layerComps.length !== 4)
      throw Error('Unexpected layer or comp count');
  }
  function close() {
    if (d && app.documents.length && d.id === app.activeDocument.id) d.close(SaveOptions.DONOTSAVECHANGES);
    d = null;
  }
  try {
    app.displayDialogs = DialogModes.NO;
    for (var j = 0; j < files.length; j++) {
      var f = files[j];
      try {
        load(f);
        for (var i = 0; i < 4; i++) {
          d.layerComps[i].apply();
          if (d.layers[0].visible !== (i !== 1)) throw Error('Wrong overlay after ' + i);
          var target = new File(to.fullName + '/' + f.name.replace(/\.ps[db]$/, '-' + i + '.psd'));
          if (target.exists) throw Error('Output exists');
          var opts = new PhotoshopSaveOptions();
          opts.layers = true;
          d.saveAs(target, opts, true, Extension.LOWERCASE);
          count++;
        }
        close();
        load(target);
        d.layerComps[0].apply();
      } catch (e) {
        log.push(f.name + ' ERROR ' + e.message + '@' + e.line);
      } finally {
        close();
      }
    }
    log.push('Done ' + count);
  } finally {
    app.displayDialogs = prev;
  }
  alert(log.join('\n'));
})();
