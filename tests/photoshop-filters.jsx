// Run in Photoshop on an empty folder, then use tests/filter-migration.js
// and select the same folder a second time to re-open PhotoSuper's PSDs.
(function () {
  if (app.documents.length) throw Error('Close any open documents first.');
  var root = Folder.selectDialog('选择空文件夹生成智能滤镜测试稿，或选择已生成 edited 的同一文件夹重开');
  if (!root) return;
  var s = stringIDToTypeID,
    c = charIDToTypeID;
  var d,
    prev = app.displayDialogs,
    log = ['Photoshop ' + app.version],
    count = 0;
  var inputs = new Folder(root.fullName + '/inputs');
  var original = new Folder(root.fullName + '/source');
  var reference = new Folder(root.fullName + '/expected');
  var edited = new Folder(root.fullName + '/edited');
  var back = new Folder(root.fullName + '/returned');
  function create(dir) {
    if (dir.exists || !dir.create()) throw Error('Need a fresh directory ' + dir.name);
  }
  function target(dir, name) {
    var f = new File(dir.fullName + '/' + name + '.psd');
    if (f.exists) throw Error('Refusing to overwrite ' + f.name);
    return f;
  }
  function close() {
    if (d && app.documents.length && app.activeDocument.id === d.id) d.close(SaveOptions.DONOTSAVECHANGES);
    d = null;
  }
  function save(dir, key) {
    var opts = new PhotoshopSaveOptions();
    opts.layers = true;
    d.saveAs(target(dir, key), opts, true, Extension.LOWERCASE);
  }
  // Small uncompressed RGB PSD. Red and green encode source positions.
  function word(v) {
    return String.fromCharCode((v >>> 8) & 255, v & 255);
  }
  function dword(v) {
    return word(v >>> 16) + word(v);
  }
  function ramp(name, w, h, depth, flat) {
    var f = target(inputs, name);
    f.encoding = 'BINARY';
    if (!f.open('w')) throw Error('write');
    try {
      f.write(
        '8BPS' +
          word(1) +
          dword(0) +
          word(0) +
          word(3) +
          dword(h) +
          dword(w) +
          word(depth) +
          word(3) +
          dword(0) +
          dword(0) +
          dword(0) +
          word(0)
      );
      for (var channel = 0; channel < 3; channel++)
        for (var y = 0; y < h; y++) {
          var row = '';
          for (var x = 0; x < w; x++) {
            var v = flat ? 128 : channel === 0 ? x : channel === 1 ? y : (x * 73 + y * 89 + ((x * y) % 47)) & 255;
            row += depth === 8 ? String.fromCharCode(v & 255) : word(flat ? 32768 : v * 64);
          }
          f.write(row);
        }
    } finally {
      f.close();
    }
    return f;
  }

  function makeWave(n, seed, low, hi, min, max, x, y, type, wrap) {
    var a = new ActionDescriptor();
    a.putEnumerated(c('Wvtp'), c('Wvtp'), c(type || 'WvSn'));
    a.putInteger(c('NmbG'), n);
    a.putInteger(c('WLMn'), low);
    a.putInteger(c('WLMx'), hi);
    a.putInteger(c('AmMn'), min);
    a.putInteger(c('AmMx'), max);
    a.putInteger(c('SclH'), x || 100);
    a.putInteger(c('SclV'), y || 100);
    a.putEnumerated(c('UndA'), c('UndA'), c(wrap ? 'WrpA' : 'RptE'));
    a.putInteger(c('RndS'), seed);
    executeAction(c('Wave'), a, DialogModes.NO);
  }

  function mist(seed, kind, a, b) {
    var desc = new ActionDescriptor();
    if (kind === 'Fbrs') {
      desc.putInteger(c('Vrnc'), a);
      desc.putInteger(c('Strg'), b);
      desc.putInteger(c('RndS'), seed);
    } else desc.putInteger(c('FlRs'), seed);
    executeAction(c(kind), desc, DialogModes.NO);
  }
  function makeNoise(seed, n, gauss, mono) {
    var a = new ActionDescriptor();
    a.putEnumerated(c('Dstr'), c('Dstr'), c(gauss ? 'Gsn ' : 'Unfr'));
    a.putUnitDouble(c('Nose'), c('#Prc'), n);
    a.putBoolean(c('Mnch'), !!mono);
    a.putInteger(c('FlRs'), seed);
    executeAction(c('AdNs'), a, DialogModes.NO);
  }

  function doTile(seed, n, offset, kind) {
    var a = new ActionDescriptor();
    a.putInteger(c('TlNm'), n);
    a.putInteger(c('TlOf'), offset);
    a.putEnumerated(c('FlCl'), c('FlCl'), c(kind || 'FlIn'));
    a.putInteger(c('FlRs'), seed);
    executeAction(c('Tls '), a, DialogModes.NO);
  }

  function doCell(seed, size, kind) {
    var a = new ActionDescriptor();
    a.putInteger(c('ClSz'), size);
    a.putInteger(c('FlRs'), seed);
    executeAction(c(kind || 'Crst'), a, DialogModes.NO);
  }
  function doMezzo(seed, type) {
    var a = new ActionDescriptor();
    a.putEnumerated(c('MztT'), c('MztT'), c(type || 'FnDt'));
    a.putInteger(c('FlRs'), seed);
    executeAction(c('Mztn'), a, DialogModes.NO);
  }
  function blocks(name, size, depth, seed, pyramids, solid, mask, levels) {
    pair('extrude-' + name, seed, function (value) {
      var a = new ActionDescriptor();
      a.putInteger(c('ExtS'), size);
      a.putInteger(c('ExtD'), levels && value === 1 ? depth + 1 : depth);
      a.putBoolean(c('ExtF'), !!solid);
      a.putBoolean(c('ExtM'), !!mask);
      a.putEnumerated(c('ExtT'), c('ExtT'), c(pyramids ? 'Pyrm' : 'Blks'));
      a.putEnumerated(c('ExtR'), c('ExtR'), c(levels ? 'LvlB' : 'Rndm'));
      a.putInteger(c('FlRs'), value);
      executeAction(c('Extr'), a, DialogModes.NO);
    });
  }
  function editExtrude(ref) {
    function get() {
      var list = executeActionGet(ref).getObjectValue(s('smartObject')).getList(s('filterFX'));
      if (list.count !== 1 || list.getObjectValue(0).getObjectType(s('filter')) !== c('Extr'))
        throw Error('lost extrude');
      return list.getObjectValue(0).getObjectValue(s('filter'));
    }
    var fx = get(),
      depth = fx.getInteger(c('ExtD'));
    var target = new ActionReference(),
      action = new ActionDescriptor(),
      value = new ActionDescriptor();
    target.putIndex(s('filterFX'), 1);
    target.putEnumerated(s('layer'), s('ordinal'), s('targetEnum'));
    action.putReference(s('null'), target);
    fx.putInteger(c('ExtD'), depth + 1);
    value.putObject(s('filter'), c('Extr'), fx);
    action.putObject(s('filterFX'), s('filterFX'), value);
    executeAction(s('set'), action, DialogModes.NO);
    if (get().getInteger(c('ExtD')) !== depth + 1) throw Error('extrude depth edit failed');
  }
  function pair(name, seed, fn) {
    var before = d.activeHistoryState;
    fn(1);
    save(original, name);
    d.activeHistoryState = before;
    fn(seed);
    save(reference, name);
    d.activeHistoryState = before;
    count++;
  }
  function start(file, alpha) {
    if (app.documents.length) throw Error('busy');
    d = app.open(file);
    if (alpha) {
      d.activeLayer.isBackgroundLayer = false;
      d.selection.select([
        [46, 22],
        [186, 67],
        [250, 140],
        [160, 198],
        [90, 224],
        [13, 104]
      ]);
      d.selection.feather(1.5);
      d.selection.clear();
      d.selection.deselect();
    }
    executeAction(s('newPlacedLayer'), new ActionDescriptor(), DialogModes.NO);
  }
  function generate() {
    if (root.getFiles().length) throw Error('Please choose an empty directory.');
    create(inputs);
    create(original);
    create(reference);
    var r = ramp('rgb', 256, 256, 8, false);
    start(r, false);
    blocks('texture', 30, 30, 303620);
    blocks('solid', 16, 45, 85102, false, true);
    blocks('pyramids', 32, 90, 14405, true);
    blocks('levels', 19, 27, 71841, false, false, false, true);
    blocks('levels-solid', 17, 105, 1943, false, true, false, true);
    blocks('levels-pyramids', 25, 54, 69243, true, false, false, true);
    blocks('trim', 30, 68, 48526, false, false, true);
    blocks('trim-solid', 17, 28, 31080, false, true, true);
    blocks('trim-pyramids', 36, 49, 13026, true, false, true);
    pair('wave-sine', 313619, function (seed) {
      makeWave(5, seed, 10, 120, 5, 35);
    });
    pair('wave-square', 72586, function (seed) {
      makeWave(3, seed, 10, 120, 5, 35, 100, 100, 'WvSq');
    });
    pair('wave-triangle', 21218, function (seed) {
      makeWave(2, seed, 63, 64, 10, 11, 100, 100, 'WvTr');
    });
    pair('crystal-tiny', 1688914328, function (seed) {
      doCell(seed, 5);
    });
    pair('crystal-large', 71523, function (seed) {
      doCell(seed, 32);
    });
    pair('points-fine', 1688914291, function (seed) {
      doCell(seed, 3, 'Pntl');
    });
    pair('points-wide', 7123, function (seed) {
      doCell(seed, 32, 'Pntl');
    });
    pair('fibers', 307244, function (seed) {
      mist(seed, 'Fbrs', 16, 4);
    });
    pair('clouds', 308003, function (seed) {
      mist(seed, 'Clds');
    });
    pair('difference-clouds', 307655, function (seed) {
      mist(seed, 'DfrC');
    });
    pair('tiles-invert', 1234, function (seed) {
      doTile(seed, 10, 50);
    });
    pair('mezzotint-fine', 309329, function (seed) {
      doMezzo(seed, 'FnDt');
    });
    pair('mezzotint-coarse', 10023, function (seed) {
      doMezzo(seed, 'CrsD');
    });
    pair('mezzotint-lines', 20057, function (seed) {
      doMezzo(seed, 'LngL');
    });
    pair('mezzotint-strokes', 50160, function (seed) {
      doMezzo(seed, 'MdmS');
    });
    close();
    start(r, true);
    blocks('alpha', 30, 30, 303620);
    blocks('alpha-solid', 28, 37, 6105, false, true);
    blocks('alpha-pyramids', 25, 22, 11011, true);
    pair('crystal-alpha', 1688914328, function (seed) {
      doCell(seed, 5);
    });
    pair('fibers-alpha', 2119119, function (seed) {
      mist(seed, 'Fbrs', 7, 23);
    });
    pair('points-alpha', 1688914291, function (seed) {
      doCell(seed, 3, 'Pntl');
    });
    pair('tiles-alpha', 1211674, function (seed) {
      doTile(seed, 4, 39);
    });
    close();
    start(ramp('portrait', 123, 216, 8, false), false);
    blocks('portrait', 11, 60, 69795);
    blocks('portrait-levels', 25, 50, 1712, false, false, true, true);
    blocks('portrait-pyramids', 27, 28, 8405, true);
    pair('tiles-portrait', 77, function (seed) {
      doTile(seed, 4, 40);
    });
    pair('crystal-portrait', 5413, function (seed) {
      doCell(seed, 19);
    });
    pair('clouds-portrait', 1999, function (seed) {
      mist(seed, 'Clds');
    });
    pair('points-portrait', 8199, function (seed) {
      doCell(seed, 7, 'Pntl');
    });
    close();
    for (var bits = 8; bits <= 16; bits += 8) {
      start(ramp('gray' + bits, 256, 256, bits, true), false);
      pair('noise-gauss' + bits, 909937, function (seed) {
        makeNoise(seed, 12.5, true, false);
      });
      pair('noise-mono' + bits, 73, function (seed) {
        makeNoise(seed, 27, false, true);
      });
      if (bits === 16) {
        pair('fibers16', 264797, function (seed) {
          mist(seed, 'Fbrs', 44, 26);
        });
        pair('clouds16', 308003, function (seed) {
          mist(seed, 'Clds');
        });
        pair('difference-clouds16', 307655, function (seed) {
          mist(seed, 'DfrC');
        });
      }
      pair('noise-small' + bits, 7, function (seed) {
        makeNoise(seed, 3.1, false, false);
      });
      close();
    }
  }
  function verify() {
    if (!original.exists || !reference.exists) throw Error('Missing comparison files');
    create(back);
    var files = original.getFiles('*.psd');
    for (var i = 0; i < files.length; i++) {
      var name = files[i].name;
      if (!/^[a-z0-9-]+\.psd$/.test(name)) throw Error('unexpected name');
      var candidate = new File(edited.fullName + '/' + name);
      if (!candidate.exists || app.documents.length) throw Error('missing result or document busy');
      try {
        d = app.open(candidate);
        if (d.activeLayer.kind !== LayerKind.SMARTOBJECT) throw Error('lost smart layer');
        var ref = new ActionReference();
        ref.putEnumerated(s('layer'), s('ordinal'), s('targetEnum'));
        var layer = executeActionGet(ref);
        if (!layer.hasKey(s('smartObject'))) throw Error('missing embedded object');
        save(back, name.replace(/\.psd$/, ''));
        if (/^extrude-/.test(name)) editExtrude(ref);
        count++;
      } catch (e) {
        log.push(name + ' ERROR ' + e.message + '@' + e.line);
      } finally {
        close();
      }
    }
  }
  try {
    app.displayDialogs = DialogModes.NO;
    if (edited.exists) verify();
    else generate();
    log.push('Done ' + count);
  } finally {
    try {
      close();
    } finally {
      app.displayDialogs = prev;
    }
  }
  alert(log.join('\n'));
})();
