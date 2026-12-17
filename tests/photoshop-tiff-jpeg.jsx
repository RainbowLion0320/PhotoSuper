// Only the synthetic cases prepared by tests/tiff-jpeg.js are accepted.
// First run writes source TIFF files. Second run checks actual deliverables.
(function () {
  if (app.documents.length) throw Error('Close other documents before the test');
  var root = Folder.selectDialog('选择 JPEG TIFF 合成稿测试目录');
  if (!root) return;
  var again = new Folder(root.fullName + '/edited').exists;
  var input = new Folder(root.fullName + (again ? '/edited' : '/seed'));
  var output = new Folder(root.fullName + (again ? '/returned' : '/authored'));
  if (!input.exists || output.exists || !output.create()) throw Error('Require fresh image test directory');
  var d = null,
    prev = app.displayDialogs,
    log = [];
  function finish() {
    if (d && app.documents.length && app.activeDocument.id === d.id) d.close(SaveOptions.DONOTSAVECHANGES);
    d = null;
  }
  function save(name, options) {
    var f = new File(output.fullName + '/' + name);
    if (f.exists) throw Error('Output exists');
    try {
      options.embedColorProfile = !!d.colorProfileName;
    } catch (noProfile) {
      options.embedColorProfile = false;
    }
    d.saveAs(f, options, true, Extension.LOWERCASE);
    return f;
  }
  function psd(name) {
    var o = new PhotoshopSaveOptions();
    o.layers = true;
    o.alphaChannels = true;
    o.spotColors = true;
    save(name + '.psd', o);
  }
  function generate(file) {
    for (var j = 0; j < 2; j++) {
      d = app.open(file);
      var name = file.name.split('.')[0] + (j ? '-flat' : '-layers');
      if (d.bitsPerChannel !== BitsPerChannelType.EIGHT) d.bitsPerChannel = BitsPerChannelType.EIGHT;
      if (j) d.flatten();
      var opts = new TiffSaveOptions();
      opts.imageCompression = TIFFEncoding.JPEG;
      opts.jpegQuality = 10;
      opts.layers = !j;
      opts.byteOrder = ByteOrder.IBM;
      opts.transparency = false;
      opts.spotColors = false;
      opts.alphaChannels = false;
      var saved = save(name + '.tif', opts);
      finish();
      d = app.open(saved);
      psd(name);
      finish();
    }
  }
  function checkFile(file, key) {
    d = app.open(file);
    if (/-layers-/.test(key)) {
      if (d.layers[0].name !== 'Edited in PhotoSuper') throw Error('No renamed layer');
      d.layers[0].name = 'Returned from Photoshop';
      var previous = d.layers[0].visible;
      d.layers[0].visible = !previous;
      d.layers[0].visible = previous;
    }
    psd(key);
    finish();
  }
  var files = input.getFiles(function (f) {
    return (
      f instanceof File &&
      (again
        ? /^(type|gray|cmyk)-(layers|flat)-(one|strips|tile)\.tif$/.test(f.name)
        : /^(type|gray|lab|cmyk)\.psd$/.test(f.name))
    );
  });
  if (files.length !== (again ? 18 : 4)) throw Error('Wrong test set ' + files.length);
  try {
    app.displayDialogs = DialogModes.NO;
    for (var i = 0; i < files.length; i++) {
      try {
        if (again) checkFile(files[i], files[i].name.split('.')[0]);
        else generate(files[i]);
      } catch (e) {
        log.push(files[i].name + ' ' + e.message + ' @' + e.line);
      } finally {
        finish();
      }
    }
  } finally {
    app.displayDialogs = prev;
  }
  if (!log.length) log.push('Photoshop ' + app.version + ' checked ' + files.length + ' synthetic inputs');
  alert(log.join('\n'));
})();
