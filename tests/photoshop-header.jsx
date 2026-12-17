// Run only on a folder produced by tests/hdr-header.js.
(function () {
  if (app.documents.length) throw Error('Close other documents before this synthetic test.');
  var root = Folder.selectDialog('选择生成了 input 的 HDR 合成测试目录');
  if (!root) return;
  var input = new Folder(root.fullName + '/input'),
    to = new Folder(root.fullName + '/returned');
  if (!input.exists || to.exists || !to.create()) throw Error('Use a new test directory');
  var files = input.getFiles(/\.(psd|psb)$/i),
    d = null,
    log = [],
    prev = app.displayDialogs;
  function closeOwn() {
    if (d && app.documents.length && app.activeDocument.id === d.id) d.close(SaveOptions.DONOTSAVECHANGES);
    d = null;
  }
  try {
    app.displayDialogs = DialogModes.NO;
    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      if (!/^(rgb|grayscale|camera)-[a-z-]+\.ps[bd]$/.test(f.name) || app.documents.length)
        throw Error('Unexpected source');
      try {
        d = app.open(f);
        var expected = /-lower/.test(f.name) ? BitsPerChannelType.SIXTEEN : BitsPerChannelType.THIRTYTWO;
        if (d.bitsPerChannel !== expected) throw Error('Unexpected bit depth');
        var layer = d.artLayers.add();
        layer.name = 'HDR header check';
        var color = new SolidColor();
        color.rgb.red = 40;
        color.rgb.green = 179;
        color.rgb.blue = 225;
        function px(n) {
          return new UnitValue(n, 'px');
        }
        d.selection.select([
          [px(0), px(0)],
          [px(2), px(0)],
          [px(2), px(2)],
          [px(0), px(2)]
        ]);
        d.selection.fill(color);
        d.selection.deselect();
        var opts = new PhotoshopSaveOptions();
        opts.layers = true;
        opts.alphaChannels = true;
        var dest = new File(to.fullName + '/' + f.name.replace(/\.psb$/, '.psd'));
        if (dest.exists) throw Error('Existing target');
        d.saveAs(dest, opts, true, Extension.LOWERCASE);
        closeOwn();
        d = app.open(dest);
        if (d.bitsPerChannel !== expected || d.artLayers.getByName('HDR header check').kind !== LayerKind.NORMAL)
          throw Error('Reopen check failed');
      } catch (error) {
        log.push(f.name + ' L' + error.line + ' ' + error.message);
      } finally {
        closeOwn();
      }
    }
  } finally {
    app.displayDialogs = prev;
  }
  log.push('Photoshop ' + app.version + ' tested ' + files.length + ' files with ' + log.length + ' errors');
  alert(log.join('\n'));
})();
