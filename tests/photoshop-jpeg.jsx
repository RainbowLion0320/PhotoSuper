// Only the synthetic cases prepared by tests/jpeg-migration.js are accepted.
// First run writes source JPEG/EPS files. Second run checks actual deliverables.
(function () {
  if (app.documents.length) throw Error('Close other documents before the test');
  var root = Folder.selectDialog('选择 JPEG、EPS 和 PDF 合成稿测试目录');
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
    if (/\.jpg$/.test(name)) options.embedColorProfile = true;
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
  function getNames() {
    var names = [];
    for (var j = 0; j < d.pathItems.length; j++) names.push(d.pathItems[j].name + ' ' + d.pathItems[j].kind);
    return names.join('/');
  }
  function checkFile(file, key, edit) {
    d = app.open(file);
    var names = getNames();
    if (edit && /^cmyk-(base|progressive|scaled)$/.test(key)) {
      if (names.indexOf('裁切 PathKind.CLIPPINGPATH') < 0 || names.indexOf('产品 PathKind.NORMALPATH') < 0)
        throw Error('Missing paths ' + names);
      if (Math.abs(d.resolution - 300) > 0.01) throw Error('Resolution ' + d.resolution);
    }
    if (edit && /-source$/.test(key)) {
      d.activeLayer.name = 'Edited in Photoshop';
      d.activeLayer.visible = false;
      d.activeLayer.visible = true;
    }
    psd(key);
    finish();
  }
  function generate(file) {
    var key = file.name.split('.')[0];
    d = app.open(file);
    if (key === 'gray' && d.bitsPerChannel !== BitsPerChannelType.EIGHT) d.bitsPerChannel = BitsPerChannelType.EIGHT;
    var direct = new EPSSaveOptions();
    direct.encoding = SaveEncoding.BINARY;
    direct.preview = Preview.NONE;
    var saved = [[save(key + '-binary.eps', direct), key + '-binary']];
    if (key !== 'bitmap' && key !== 'lab') {
      var jpeg = new JPEGSaveOptions();
      jpeg.quality = 10;
      saved.push([save(key + '-base.jpg', jpeg), key + '-base']);
      jpeg.formatOptions = FormatOptions.PROGRESSIVE;
      jpeg.scans = 3;
      saved.push([save(key + '-progressive.jpg', jpeg), key + '-progressive']);
      direct.encoding = SaveEncoding.JPEGHIGH;
      saved.push([save(key + '-photo.eps', direct), key + '-photo']);
    }
    finish();
    for (var i = 0; i < saved.length; i++) checkFile(saved[i][0], saved[i][1], false);
  }
  var files = input.getFiles(function (f) {
    return (
      f instanceof File &&
      (again
        ? /^(rgb|gray|cmyk|lab|bitmap)-(base|progressive|scaled|binary|hex|ascii85|photo|page|source)\.(jpg|eps|pdf|psd)$/.test(
            f.name
          )
        : /^(rgb|gray|cmyk|bitmap)\.psd$/.test(f.name))
    );
  });
  if (files.length !== (again ? 33 : 4)) throw Error('Wrong test set ' + files.length);
  try {
    app.displayDialogs = DialogModes.NO;
    for (var i = 0; i < files.length; i++) {
      try {
        if (again) checkFile(files[i], files[i].name.split('.')[0], true);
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
