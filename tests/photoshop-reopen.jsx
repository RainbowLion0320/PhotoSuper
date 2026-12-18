// Recompose generated synthetic fixtures from a test directory in Photoshop.
(function () {
  if (app.documents.length) throw Error('Close open documents before the test.');
  var root = Folder.selectDialog('选择 PhotoSuper 生成的测试目录');
  if (!root) return;
  var from = new Folder(root.fullName + '/input');
  var to = new Folder(root.fullName + '/returned');
  if (!from.exists || !new File(from.fullName + '/cases.json').exists || to.exists || !to.create())
    throw Error('Check the source and destination directories.');
  var files = from.getFiles(function (file) {
      return file instanceof File && (/\.psd$/.test(file.name) || /^edge-[a-z0-9-]+\.(psb|pdf|tif)$/.test(file.name));
    }),
    log = ['Photoshop ' + app.version],
    count = 0;
  var prev = app.displayDialogs;
  try {
    app.displayDialogs = DialogModes.NO;
    for (var j = 0; j < files.length; j++) {
      if (app.documents.length) throw Error('Photoshop is busy');
      var f = files[j],
        d = null;
      if (!/^[a-z0-9-]+\.(psd|psb|pdf|tif)$/.test(f.name)) throw Error('Unexpected filename');
      try {
        d = app.open(f);
        if (/^(edge-)?appearance-/.test(f.name)) {
          if (d.layers.length !== 1) throw Error('Expected a merged appearance copy');
          var scratch = d.artLayers.add();
          scratch.remove();
        } else {
          if (d.layers.length < 2) throw Error('Lost a layer');
          d.activeLayer = d.layers[0];
          var visible = d.activeLayer.visible;
          d.activeLayer.visible = !visible;
          d.activeLayer.visible = visible;
          if (/^edge-delivery-/.test(f.name)) {
            var headline = d.activeLayer;
            if (headline.kind !== LayerKind.TEXT) throw Error('Lost editable headline');
            var previous = headline.textItem.contents;
            if (previous !== 'EDIT' && previous !== 'NEXT') throw Error('Unexpected title');
            headline.textItem.contents = previous === 'EDIT' ? 'NEXT' : 'DONE';
          }
        }
        var opts = new PhotoshopSaveOptions();
        opts.layers = true;
        var target = new File(to.fullName + '/' + f.name.replace(/\.[a-z]+$/, '.psd'));
        if (target.exists) throw Error('Output exists');
        d.saveAs(target, opts, true, Extension.LOWERCASE);
        if (/^(edge-)?(type|baseline|oversize|tilted|bottom)-cache\.(psd|psb)$/.test(f.name)) {
          d.close(SaveOptions.DONOTSAVECHANGES);
          d = null;
          d = app.open(target);
          if (d.layers[0].kind !== LayerKind.TEXT || d.layers[0].textItem.contents !== 'Format 9g')
            throw Error('Expected an editable recovered title');
          d.layers[0].textItem.contents = 'Updated 3g';
          var edited = new File(to.fullName + '/edited-' + target.name);
          if (edited.exists) throw Error('Edited title already exists');
          d.saveAs(edited, opts, true, Extension.LOWERCASE);
          d.close(SaveOptions.DONOTSAVECHANGES);
          d = null;
          d = app.open(edited);
          if (d.layers[0].kind !== LayerKind.TEXT || d.layers[0].textItem.contents !== 'Updated 3g')
            throw Error('Recovered text change missing after Photoshop save');
        }
        if (/^edge-delivery-/.test(f.name)) {
          d.close(SaveOptions.DONOTSAVECHANGES);
          d = null;
          d = app.open(target);
          if (d.layers[0].kind !== LayerKind.TEXT ||
              d.layers[0].textItem.contents !== (previous === 'EDIT' ? 'NEXT' : 'DONE'))
            throw Error('Headline changed on reopen');
        }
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
