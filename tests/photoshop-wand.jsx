// Recompute the masks only on synthetic files from tests/wand-native.js.
// Keep PhotoSuper's original Alpha channels beside Adobe's for comparison.
(function () {
  if (app.documents.length) throw Error('Close open documents before the test.');
  var root = Folder.selectDialog('选择 tests/wand-native.js 的测试目录');
  if (!root) return;
  var from = new Folder(root.fullName + '/input');
  var to = new Folder(root.fullName + '/returned');
  if (!from.exists || !new File(from.fullName + '/cases.json').exists || to.exists)
    throw Error('Check the source and destination directories.');
  var files = from.getFiles(function (f) {
    return f instanceof File && /^edge-wand-(rgb|grayscale|lab|cmyk)(8|16|32)\.(psb|psd)$/.test(f.name);
  });
  if (files.length !== 10 || !to.create()) throw Error('Expected ten synthetic swatches.');
  var prev = app.displayDialogs, log = ['Photoshop ' + app.version];
  var tests = [
    ['Exact', 12, 13, 0, false, true],
    ['Neighbor', 12, 13, 0],
    ['Low', 143, 112, 1],
    ['Odd', 143, 112, 21],
    ['Range', 143, 112, 47],
    ['Merge', 143, 112, 47, false, false, true],
    ['Smooth', 143, 112, 47, true],
    ['Flood', 143, 112, 47, false, true],
    ['Edge', 143, 112, 47, true, true],
    ['Wide', 143, 112, 137, true],
    ['Hole', 4, 218, 20, false, true],
    ['Clear', 4, 218, 20, true],
    ['All', 143, 112, 255]
  ];
  var id = charIDToTypeID;
  function select(d, row) {
    d.activeChannels = d.componentChannels;
    var desc = new ActionDescriptor(), ref = new ActionReference(), point = new ActionDescriptor();
    ref.putProperty(id('Chnl'), id('fsel'));
    desc.putReference(id('null'), ref);
    point.putUnitDouble(id('Hrzn'), id('#Pxl'), row[1]);
    point.putUnitDouble(id('Vrtc'), id('#Pxl'), row[2]);
    desc.putObject(id('T   '), id('Pnt '), point);
    desc.putInteger(id('Tlrn'), row[3]);
    desc.putBoolean(id('AntA'), !!row[4]);
    desc.putBoolean(id('Cntg'), !!row[5]);
    desc.putBoolean(id('Mrgd'), !!row[6]);
    executeAction(id('setd'), desc, DialogModes.NO);
    var channel = d.channels.add();
    channel.name = 'PS_' + row[0];
    d.selection.store(channel, SelectionType.REPLACE);
    d.selection.deselect();
    d.activeChannels = d.componentChannels;
  }
  try {
    app.displayDialogs = DialogModes.NO;
    for (var i = 0; i < files.length; i++) {
      if (app.documents.length) throw Error('Photoshop is busy.');
      var f = files[i], d = null;
      try {
        d = app.open(f);
        if (d.layers.length !== 2 || d.layers[0].name !== 'Canvas' ||
            d.channels.length !== d.componentChannels.length + 14 ||
            d.width.as('px') !== 337 || d.height.as('px') !== 233)
          throw Error('Unexpected test image.');
        d.activeLayer = d.layers[0];
        if (d.bitsPerChannel !== BitsPerChannelType.THIRTYTWO) {
          for (var j = 0; j < tests.length; j++) select(d, tests[j]);
        }
        var opts = new PhotoshopSaveOptions();
        opts.layers = true;
        opts.alphaChannels = true;
        opts.embedColorProfile = true;
        var out = new File(to.fullName + '/' + f.name.replace(/\.psb$/, '.psd'));
        if (out.exists || app.documents.length !== 1 || app.activeDocument.id !== d.id)
          throw Error('Unexpected file or document.');
        d.saveAs(out, opts, true, Extension.LOWERCASE);
        log.push(f.name + ' ' + (d.channels.length - d.componentChannels.length));
      } finally {
        if (d && app.documents.length === 1 && app.activeDocument.id === d.id)
          d.close(SaveOptions.DONOTSAVECHANGES);
      }
    }
  } finally {
    app.displayDialogs = prev;
  }
  alert(log.join('\n'));
})();
