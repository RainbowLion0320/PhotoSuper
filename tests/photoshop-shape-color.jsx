// Runs only on generated fixtures in the edited/returned subdirectory.
// Photoshop discards the cached shape planes so the saved appearance
// exercises actual live fill and stroke controls.
(function () {
  if (app.documents.length) throw Error('Close open documents before the test.');
  var root = Folder.selectDialog('选择 tests/shape-color.js 的测试目录');
  if (!root) return;
  var prior = app.displayDialogs;
  var from = new Folder(root.fullName + '/edited/returned'),
    to = new Folder(root.fullName + '/edited/native');
  if (
    !from.exists ||
    !new File(root.fullName + '/edited/input/cases.json').exists ||
    to.exists ||
    !to.create()
  )
    throw Error('Check the source and destination directories.');
  var log = ['Photoshop ' + app.version],
    sid = stringIDToTypeID,
    cid = charIDToTypeID;
  var files = from.getFiles(function (f) {
    return f instanceof File && /^edge-ink-(cmyk|lab)(8|16)(-large)?\.psd$/.test(f.name);
  });
  if (files.length !== 8) throw Error('Expected 8 synthetic fixtures');
  function ink(press, nums) {
    var desc = new ActionDescriptor(),
      color = new ActionDescriptor();
    var ks = press ? ['Cyn ', 'Mgnt', 'Ylw ', 'Blck'] : ['Lmnc', 'A   ', 'B   '];
    for (var i = 0; i < ks.length; i++) color.putDouble(cid(ks[i]), nums[i]);
    desc.putObject(cid('Clr '), cid(press ? 'CMYC' : 'LbCl'), color);
    return desc;
  }
  function paintInk(press, f, s) {
    var ref = new ActionReference();
    ref.putEnumerated(sid('contentLayer'), sid('ordinal'), sid('targetEnum'));
    var desc = new ActionDescriptor();
    desc.putReference(sid('null'), ref);
    var col = new ActionDescriptor();
    col.putObject(sid('fillContents'), sid('solidColorLayer'), ink(press, f));
    if (s) {
      var stroke = new ActionDescriptor();
      stroke.putInteger(sid('strokeStyleVersion'), 2);
      stroke.putObject(sid('strokeStyleContent'), sid('solidColorLayer'), ink(press, s));
      col.putObject(sid('strokeStyle'), sid('strokeStyle'), stroke);
    }
    desc.putObject(sid('to'), sid('shapeStyle'), col);
    executeAction(sid('set'), desc, DialogModes.NO);
  }

  function checkInk(color, press, nums) {
    var keys = press ? ['Cyn ', 'Mgnt', 'Ylw ', 'Blck'] : ['Lmnc', 'A   ', 'B   '];
    for (var i = 0; i < keys.length; i++)
      if (Math.abs(color.getDouble(cid(keys[i])) - nums[i]) > 0.00001) throw Error('Unexpected ' + keys[i]);
  }
  function select(d) {
    if (d.layers.length !== 66 || d.width.as('px') !== 96 || d.height.as('px') !== 96)
      throw Error('Unexpected shape document');
    d.activeLayer = d.artLayers.getByName('Swatch 63');
    if (d.activeLayer.kind !== LayerKind.SOLIDFILL) throw Error('Shape is no longer editable');
  }
  try {
    app.displayDialogs = DialogModes.NO;
    for (var j = 0; j < files.length; j++) {
      if (app.documents.length) throw Error('Photoshop is busy');
      var f = files[j],
        target = new File(to.fullName + '/' + f.name),
        d = null;
      if (target.exists) throw Error('Output exists');
      var press = f.name.indexOf('cmyk') >= 0;
      var fill = press ? [10, 2, 78, 5] : [42.13, 22.4, 34],
        stroke = press ? [12, 90, 40, 17.23] : [56, -17, 109];
      try {
        d = app.open(f);
        select(d);
        paintInk(press, fill, stroke);
        var opts = new PhotoshopSaveOptions();
        opts.layers = true;
        opts.alphaChannels = true;
        opts.embedColorProfile = true;
        d.saveAs(target, opts, true, Extension.LOWERCASE);
        d.close(SaveOptions.DONOTSAVECHANGES);
        d = null;
        d = app.open(target);
        select(d);
        var ref = new ActionReference();
        ref.putEnumerated(sid('layer'), sid('ordinal'), sid('targetEnum'));
        var got = executeActionGet(ref);
        var content = got.getList(sid('adjustment')).getObjectValue(0);
        var style = got.getObjectValue(sid('AGMStrokeStyleInfo')).getObjectValue(sid('strokeStyleContent'));
        checkInk(content.getObjectValue(cid('Clr ')), press, fill);
        checkInk(style.getObjectValue(cid('Clr ')), press, stroke);
      } finally {
        if (d && app.documents.length === 1 && app.activeDocument.id === d.id)
          d.close(SaveOptions.DONOTSAVECHANGES);
      }
    }
    log.push('Recolored and reopened ' + files.length);
  } finally {
    app.displayDialogs = prior;
  }
  alert(log.join('\n'));
})();
