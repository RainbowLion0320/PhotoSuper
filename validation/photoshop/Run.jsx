#target photoshop
// PhotoSuper desktop acceptance checks. ES3 for Photoshop ExtendScript.
// Run locally with File > Scripts > Browse. No downloads or active artwork.
// The script only opens copies below a new, unique output directory.
(function () {
    var root = new File($.fileName).parent;
    var sources = new Folder(root.fullName + "/cases");
    var out, inputs, replies, previews, checkpoints;
    var preserved = {}, original = null, phase;
    var fields = "file,length,adler,width,height,mode,depth,resolution,layers,groups,text,smart,filters,adjustments,fills,masks,vectors,effects,boards,comps,extraChannels,paths,frames,timeline,slices,typeTarget,smartTarget".split(",");
    function check(ok, reason) { if (!ok) throw new Error(reason); }
    function maybe(get) { try { return get(); } catch (e) { return null; } }
    function quote(v) {
        if (v === null || typeof v === "undefined") return "null";
        if (typeof v === "boolean") return v ? "true" : "false";
        if (typeof v === "number") return isFinite(v) ? String(v) : "null";
        if (typeof v === "string") return '"' + v.replace(/["\\\x00-\x1f\u2028\u2029]/g, function (c) {
            return "\\u" + ("0000" + c.charCodeAt(0).toString(16)).slice(-4);
        }) + '"';
        var parts = [], i;
        if (v instanceof Array) {
            for (i = 0; i < v.length; i++) parts.push(quote(v[i]));
            return "[" + parts.join(",") + "]";
        }
        for (i in v) if (v.hasOwnProperty(i)) parts.push(quote(i) + ":" + quote(v[i]));
        return "{" + parts.join(",") + "}";
    }
    function failure(e) {
        var s = String(e.message || e);
        if (/[\/\\]/.test(s)) s = "Host error. Check the document locally.";
        return { message: s.slice(0, 350), number: Number(e.number || 0), line: Number(e.line || 0) };
    }
    function file(dir, name) { return new File(dir.fullName + "/" + name); }
    function mkdir(dir, name) {
        var dest = new Folder(dir.fullName + "/" + name);
        check(!dest.exists && dest.create() && !dest.alias, "Cannot create a fresh results folder.");
        return dest;
    }
    function write(to, value) {
        check(!to.exists, "Will not overwrite an existing report.");
        to.encoding = "UTF-8";
        check(to.open("w"), "Cannot create the report.");
        try { check(to.write(quote(value)), "Cannot finish writing the report."); }
        finally { to.close(); }
    }
    function loadSuite() {
        var f = file(root, "suite.tsv"), rows, data = [], seen = {}, i, k, values, spec;
        check(f.exists && !f.alias && f.length < 65536 && sources.exists && !sources.alias, "Keep Run.jsx beside suite.tsv and the cases folder.");
        f.encoding = "UTF-8";
        check(f.open("r"), "Cannot read suite.tsv");
        try { rows = f.read().replace(/^\uFEFF/, "").replace(/\s+$/, "").split(/\r\n|\r|\n/); }
        finally { f.close(); }
        check(rows.length >= 3 && rows.length <= 66 && /^PhotoSuper\t1\t(outbound|return)$/.test(rows[0]) && rows[1] === fields.join("\t"), "Invalid suite.tsv");
        phase = rows[0].split("\t")[2];
        for (i = 2; i < rows.length; i++) {
            values = rows[i].split("\t");
            check(values.length === fields.length && /^[a-z0-9][a-z0-9-]{0,48}\.(ps[db]|tif|pdf)$/.test(values[0]) &&
                  !seen[values[0]], "Invalid or duplicate fixture.");
            seen[values[0]] = true;
            spec = {};
            for (k = 0; k < fields.length; k++) {
                if (fields[k] === "file" || fields[k] === "mode") spec[fields[k]] = values[k];
                else {
                    check(/^\d{1,10}$/.test(values[k]), "Invalid test parameters.");
                    spec[fields[k]] = Number(values[k]);
                }
            }
            check(spec.length > 26 && spec.length <= 67108864, "Fixture is outside the test size limit.");
            data.push(spec);
        }
        return data;
    }
    // Accidental modification check. Only run scripts and PSDs you trust.
    function adler(f) {
        var a = 1, b = 0, part, i, size = 0;
        f.encoding = "BINARY";
        check(f.open("r"), "Cannot read input copy.");
        f.encoding = "BINARY";
        try {
            while (!f.eof) {
                part = f.read(32768);
                if (part.length === 0) break;
                size += part.length;
                for (i = 0; i < part.length; i++) {
                    a += part.charCodeAt(i) & 255;
                    if (a >= 65521) a -= 65521;
                    b += a;
                    if (b >= 65521) b -= 65521;
                }
            }
        } finally { f.close(); }
        check(size === f.length, "Interrupted read.");
        return b * 65536 + a;
    }
    function remember() {
        var i;
        for (i = 0; i < app.documents.length; i++) preserved["d" + app.documents[i].id] = true;
        original = app.documents.length ? app.activeDocument : null;
    }
    function guard(d) {
        check(d && typeof d.id === "number" && !preserved["d" + d.id] && app.activeDocument.id === d.id,
              "Unexpected active document. Check stopped for this file.");
    }
    function openCopy(f) {
        var before = app.documents.length, d = app.open(f);
        check(app.documents.length === before + 1, "Could not open an independent document.");
        guard(d);
        return d;
    }
    function close(d) {
        if (d && typeof d.id === "number" && !preserved["d" + d.id]) d.close(SaveOptions.DONOTSAVECHANGES);
    }
    function saveCopy(d, dest) {
        guard(d);
        check(!dest.exists, "Refusing to overwrite a file.");
        if (/\.psb$/i.test(dest.name)) {
            var command = new ActionDescriptor(), large = new ActionDescriptor();
            large.putBoolean(stringIDToTypeID("maximizeCompatibility"), true);
            command.putObject(stringIDToTypeID("as"), stringIDToTypeID("largeDocumentFormat"), large);
            command.putPath(stringIDToTypeID("in"), dest);
            command.putBoolean(stringIDToTypeID("copy"), true);
            command.putBoolean(stringIDToTypeID("lowerCase"), true);
            executeAction(stringIDToTypeID("save"), command, DialogModes.NO);
        } else {
            var tiff = /\.tif$/i.test(dest.name);
            var pdf = /\.pdf$/i.test(dest.name);
            // ExtendScript may evaluate chained conditionals left to right.
            // In that case a PDFSaveOptions object becomes the TIFF condition.
            var settings;
            if (pdf) settings = new PDFSaveOptions();
            else if (tiff) settings = new TiffSaveOptions();
            else settings = new PhotoshopSaveOptions();
            if (pdf) {
                settings.preserveEditing = true;
                settings.convertToEightBit = false;
                settings.colorConversion = false;
                settings.view = false;
            }
            if (tiff) {
                settings.byteOrder = ByteOrder.IBM;
                settings.interleaveChannels = true;
                settings.transparency = true;
            }
            settings.layers = true;
            settings.alphaChannels = true;
            settings.spotColors = true;
            settings.embedColorProfile = !!maybe(function () { return d.colorProfileName; });
            settings.annotations = true;
            d.saveAs(dest, settings, true, Extension.LOWERCASE);
        }
        check(dest.exists && dest.length > 26, "Photoshop did not write the requested file.");
    }
    function descriptor(layer) {
        return maybe(function () {
            var r = new ActionReference();
            r.putIdentifier(stringIDToTypeID("layer"), layer.id);
            return executeActionGet(r);
        });
    }
    function has(desc, name) { return desc && desc.hasKey(stringIDToTypeID(name)); }
    // A linked mask can crop visible bounds. Photoshop can also refresh a
    // placed PDF's art box on the first edit. Check the placement centre.
    function placedX(layer) {
        var center = maybe(function () {
            var data = descriptor(layer).getObjectValue(stringIDToTypeID("smartObjectMore"));
            var points = data.getList(stringIDToTypeID("transform"));
            if (points.count !== 8) return null;
            return (points.getDouble(0) + points.getDouble(2) + points.getDouble(4) + points.getDouble(6)) / 4;
        });
        return center === null ? layer.bounds[0].as("px") : center;
    }
    function flag(desc, name) {
        return has(desc, name) && maybe(function () { return desc.getBoolean(stringIDToTypeID(name)); });
    }
    function find(layers, name) {
        var i, l, nested;
        for (i = 0; i < layers.length; i++) {
            l = layers[i];
            if (l.name === name) return l;
            if (l.typename === "LayerSet") {
                nested = find(l.layers, name);
                if (nested) return nested;
            }
        }
        return null;
    }
    function kindOf(l) {
        return maybe(function () { return String(l.kind).toUpperCase().replace(/^LAYERKIND\./, ""); }) || "";
    }
    function tally(layers, facts) {
        var i, l, desc, type, kind, count;
        for (i = 0; i < layers.length; i++) {
            l = layers[i];
            desc = descriptor(l);
            type = kindOf(l);
            kind = maybe(function () { return desc.getInteger(stringIDToTypeID("layerKind")); });
            facts.layers++;
            if (!desc) facts.unreadable++;
            if (flag(desc, "hasUserMask")) facts.masks++;
            if (flag(desc, "hasVectorMask")) facts.vectors++;
            if (has(desc, "layerEffects")) facts.effects++;
            if (l.typename === "LayerSet") {
                facts.groups++;
                if (flag(desc, "artboardEnabled") || has(desc, "artboard")) facts.boards++;
                tally(l.layers, facts);
            } else if (type === "TEXT" || kind === 3) {
                facts.text++;
                if (l.name === "TypeTarget") facts.typeTarget++;
            } else if (type === "SMARTOBJECT" || kind === 5 || has(desc, "smartObject")) {
                facts.smart++;
                if (l.name === "SmartTarget") facts.smartTarget++;
                count = maybe(function () { return desc.getList(stringIDToTypeID("filterFX")).count; });
                if (count === null) count = maybe(function () {
                    return desc.getObjectValue(stringIDToTypeID("smartObjectMore")).getList(stringIDToTypeID("filterFX")).count;
                });
                facts.filters += count || 0;
            } else if (/^(SOLIDFILL|GRADIENTFILL|PATTERNFILL)$/.test(type) || kind === 4 || kind === 9 || kind === 10 || kind === 11) facts.fills++;
            else if (kind === 2 || /^(BRIGHTNESSCONTRAST|CURVES|LEVELS|HUESATURATION|EXPOSURE|CHANNELMIXER|SELECTIVECOLOR|COLORLOOKUP|GRADIENTMAP)$/.test(type)) facts.adjustments++;
        }
    }
    function extraProperty(key, target) {
        var ref = new ActionReference(), s = stringIDToTypeID, c = charIDToTypeID;
        ref.putProperty(c("Prpr"), s(key));
        if (target) ref.putClass(s(target));
        else ref.putEnumerated(c("Dcmn"), c("Ordn"), c("Trgt"));
        return executeActionGet(ref);
    }
    function inspect(d, spec) {
        var mode = String(d.mode).replace(/^.*\./,"").toUpperCase();
        var bits = String(d.bitsPerChannel).replace(/^.*\./,"").toUpperCase();
        if (mode === "GRAYSCALE") mode = "Grayscale";
        if (mode === "LAB") mode = "Lab";
        if (mode === "INDEXEDCOLOR" || mode === "INDEXED") mode = "Indexed";
        if (mode === "BITMAP") mode = "Bitmap";
        if (mode === "DUOTONE") mode = "Duotone";
        if (mode === "MULTICHANNEL") mode = "Multichannel";
        var components = 1;
        if (mode === "Multichannel") components = 0;
        else if (mode === "CMYK") components = 4;
        else if (mode === "RGB" || mode === "Lab") components = 3;
        var facts = {
            width: Math.round(d.width.as("px")), height: Math.round(d.height.as("px")), mode: mode,
            depth: { EIGHT: 8, SIXTEEN: 16, THIRTYTWO: 32, ONE: 1 }[bits] || Number(bits),
            resolution: Math.round(d.resolution), layers: 0, groups: 0, text: 0, smart: 0,
            masks: 0, vectors: 0, effects: 0, boards: 0, adjustments: 0, fills: 0, filters: 0,
            unreadable: 0, typeTarget: 0, smartTarget: 0,
            profile: maybe(function () { return String(d.colorProfileName); }),
            extraChannels: d.channels.length - components,
            comps: maybe(function () { return d.layerComps.length; }),
            paths: maybe(function () { return d.pathItems.length; })
        };
        if (spec && spec.frames) facts.frames = maybe(function () {
            return extraProperty("frameCount", "animationClass").getInteger(stringIDToTypeID("frameCount"));
        });
        if (spec && spec.timeline) facts.timeline = maybe(function () {
            return Number(extraProperty("hasTimeline").getBoolean(stringIDToTypeID("hasTimeline")));
        });
        if (spec && spec.slices) facts.slices = maybe(function () {
            var k = stringIDToTypeID("slices");
            return extraProperty("slices").getObjectValue(k).getList(k).count;
        });
        tally(d.layers, facts);
        return facts;
    }
    function inspectExtras(d, spec, stage, r) {
        function compare(key, expected, actual) {
            if (actual === null) r.unchecked.push(stage + "." + key);
            else if (actual !== expected) r.differences.push({stage:stage, key:key, expected:expected, actual:actual});
        }
        if (spec.file === "analysis.psd") {
            compare("counts", 3, maybe(function () { return d.countItems.length; }));
            compare("samplers", 2, maybe(function () { return d.colorSamplers.length; }));
        }
        if (spec.file === "metadata.psd") {
            compare("metadata", true, maybe(function () { return d.info.title === "PhotoSuper proof"; }));
        }
        if (spec.file === "path-type.psb") {
            var target = find(d.layers, "TypeTarget");
            compare("pathType", true, maybe(function () {
                var s = stringIDToTypeID;
                var text = descriptor(target).getObjectValue(s("textKey"));
                var shape = text.getList(s("textShape")).getObjectValue(0);
                return shape.getEnumerationValue(s("textType")) === s("onACurve");
            }));
            compare("pathPoints", 22, maybe(function () {
                return Math.round(target.textItem.size.as("pt") * 100) / 100;
            }));
        }
    }
    function inspectAgainst(spec, facts, stage, r) {
        var i, key, value;
        for (i = 3; i < fields.length; i++) {
            key = fields[i];
            value = facts[key];
            if (value === null || typeof value === "undefined") {
                if (spec[key]) r.unchecked.push(stage + "." + key);
            } else if (key === "paths" ? value < spec[key] : value !== spec[key]) {
                if (key === "filters" && value === 0 && spec[key] > 0) r.unchecked.push(stage + ".filters");
                else r.differences.push({ stage: stage, key: key, expected: spec[key], actual: value });
            }
        }
        if (facts.unreadable) r.unchecked.push(stage + ".descriptors");
    }
    function png(d, name) {
        var target = file(previews, name + ".png"), options = new PNGSaveOptions();
        options.interlaced = false;
        guard(d);
        check(!target.exists, "PNG already exists.");
        d.saveAs(target, options, true, Extension.LOWERCASE);
        check(target.exists && target.length > 0, "No preview produced.");
        return target.name;
    }

    function test(spec) {
        var base = spec.file.replace(/\.[^.]+$/, "");
        var src = file(sources, spec.file), copy = file(inputs, spec.file), after = file(replies, spec.file);
        var d = null, marker, type, expectedText, smart, x, mx;
        var rotate = /^(Bitmap|Indexed|Duotone|Multichannel)$/.test(spec.mode);
        var rotated = {}, k;
        var r = { file: spec.file, phase: phase, adler: spec.adler, stage: "copy", steps: {}, differences: [], unchecked: [] };
        try {
            check(src.exists && !src.alias && src.length === spec.length, "Missing or resized source.");
            check(!copy.exists && src.copy(copy.fullName) && adler(copy) === spec.adler, "Copy checksum mismatch.");
            r.stage = "open";
            d = openCopy(copy);
            r.steps.open = true;
            r.before = inspect(d, spec);
            inspectAgainst(spec, r.before, "open", r);
            inspectExtras(d, spec, "open", r);
            if (phase === "return" && !rotate) check(find(d.layers, "ReturnStripe"), "PhotoSuper added layer not found.");
            if ((spec.mode === "RGB" || spec.mode === "Grayscale") && (spec.depth === 8 || spec.depth === 16)) {
                try { r.png = png(d, base); }
                catch (pe) { r.previewError = failure(pe); r.unchecked.push("png"); }
            }
            r.stage = "edit";
            guard(d);
            if (rotate) {
                check(r.before.mode === spec.mode && spec.width !== spec.height, "Unexpected rotation source.");
                for (k in spec) if (spec.hasOwnProperty(k)) rotated[k] = spec[k];
                rotated.width = spec.height;
                rotated.height = spec.width;
                d.rotateCanvas(90);
                check(d.width.as("px") === rotated.width && d.height.as("px") === rotated.height, "Rotation failed.");
                r.steps.rotate = true;
            } else {
                marker = find(d.layers, "Probe");
                check(marker, "Probe layer missing.");
                d.activeLayer = marker;
                marker.opacity = 64;
                marker.name = "PS-Verified";
                check(Math.abs(marker.opacity - 64) < 0.5, "Could not change layer opacity.");
            }
            if (spec.typeTarget) {
                r.stage = "text";
                type = find(d.layers, "TypeTarget");
                check(type && kindOf(type) === "TEXT", "Text layer no longer editable.");
                d.activeLayer = type;
                expectedText = type.textItem.contents + " P";
                type.textItem.contents = expectedText;
                type.name = "TypeTarget";
                check(type.textItem.contents === expectedText, "Text change did not take effect.");
                r.steps.type = true;
            }
            if (spec.smartTarget) {
                r.stage = "smart";
                smart = find(d.layers, "SmartTarget");
                check(smart && kindOf(smart) === "SMARTOBJECT", "Smart object no longer live.");
                d.activeLayer = smart;
                x = placedX(smart);
                smart.translate(new UnitValue(3, "px"), new UnitValue(0, "px"));
                mx = placedX(smart);
                check(Math.abs(mx - x - 3) <= 1, "Smart object did not move.");
                r.steps.smart = true;
            }
            r.steps.edit = true;
            r.stage = "save";
            saveCopy(d, after);
            r.steps.save = true;
            r.savedBytes = after.length;
            close(d); d = null;
            r.stage = "reopen";
            d = openCopy(after);
            r.steps.reopen = true;
            r.after = inspect(d, spec);
            inspectAgainst(rotate ? rotated : spec, r.after, "reopen", r);
            inspectExtras(d, spec, "reopen", r);
            if (r.before.profile !== r.after.profile) r.differences.push({stage: "reopen", key: "profile", expected: r.before.profile, actual: r.after.profile});
            r.stage = "persist";
            if (rotate) {
                check(r.after.mode === spec.mode && r.after.width === rotated.width &&
                      r.after.height === rotated.height, "Rotation or color mode did not persist.");
            } else {
                marker = find(d.layers, "PS-Verified");
                check(marker && Math.abs(marker.opacity - 64) < 0.5, "Saved edit did not persist.");
                if (phase === "return") check(find(d.layers, "ReturnStripe"), "New pixels layer missing after save.");
            }
            if (spec.typeTarget) {
                type = find(d.layers, "TypeTarget");
                check(type && kindOf(type) === "TEXT" && type.textItem.contents === expectedText, "Text changed on reopen.");
            }
            if (spec.smartTarget) {
                smart = find(d.layers, "SmartTarget");
                check(smart && kindOf(smart) === "SMARTOBJECT" && Math.abs(placedX(smart) - mx) <= 1, "Placed object changed on reopen.");
            }
            r.steps.persist = true;
            r.stage = "resume";
            if (rotate) {
                d.rotateCanvas(-90);
                check(d.width.as("px") === spec.width && d.height.as("px") === spec.height, "Cannot restore orientation.");
            } else {
                d.activeLayer = marker;
                marker.opacity = 37;
                check(Math.abs(marker.opacity - 37) < 0.5, "Cannot continue editing the reopened layer.");
            }
            if (spec.typeTarget) {
                d.activeLayer = type;
                type.textItem.contents = expectedText + "2";
                check(type.textItem.contents === expectedText + "2", "Cannot continue typing after save.");
            }
            if (spec.comps > 0) {
                d.layerComps[0].apply();
                r.steps.comp = true;
            }
            r.steps.resume = true;
            r.stage = "done";
        } catch (e) { r.error = failure(e); }
        finally {
            try { close(d); }
            catch (closeError) { r.closeError = failure(closeError); }
        }
        return r;
    }
    // Isolate native stack renderer records. All images are generated here.
    // No path from a document is read, and this diagnostic is optional.
    function stackOrigins() {
        var response = {files:[], errors:[]}, d = null, dir, i, j, col, layer, attempt;
        var values = [14,52,74,74,90,132,238];
        var codes = ["avrg","medn","maxx","minn","entr","kurt","rang","skew","stdv","summ","vari"];
        var labels = ["Mean","Median","Maximum","Minimum","Entropy","Kurtosis","Range","Skewness","Standard Deviation","Summation","Variance"];
        function px(n) { return new UnitValue(n, "px"); }
        function capture(code) {
            var f = file(dir, code + ".psd");
            saveCopy(d, f);
            response.files.push({code:code, length:f.length, adler:adler(f)});
        }
        function action(id, desc) {
            guard(d);
            executeAction(stringIDToTypeID(id), desc, DialogModes.NO);
            guard(d);
        }
        try {
            dir = mkdir(out, "stack-controls");
            var count = app.documents.length;
            d = app.documents.add(px(96), px(80), 72, "PhotoSuper Stack Measurements", NewDocumentMode.RGB, DocumentFill.TRANSPARENT);
            check(app.documents.length === count + 1, "Stack control creation failed.");
            guard(d);
            for (i = 0; i < values.length; i++) {
                layer = i ? d.artLayers.add() : d.activeLayer;
                layer.name = "Exposure " + (i + 1);
                col = new SolidColor();
                col.rgb.red = values[i]; col.rgb.green = 255 - values[i]; col.rgb.blue = 42 + 10*i;
                d.selection.select([[px(0),px(0)],[px(90),px(0)],[px(90),px(80)],[px(0),px(80)]]);
                d.selection.fill(col);
                d.selection.deselect();
            }
            capture("source");
            var pick = new ActionDescriptor(), ref = new ActionReference();
            ref.putEnumerated(charIDToTypeID("Lyr "), charIDToTypeID("Ordn"), charIDToTypeID("Trgt"));
            pick.putReference(charIDToTypeID("null"), ref);
            action("selectAllLayers", pick);
            action("newPlacedLayer", new ActionDescriptor());
            check(d.layers.length === 1, "Photoshop did not combine every control layer.");
            capture("plain");
            for (j = 0; j < codes.length; j++) {
                try {
                    attempt = new ActionDescriptor();
                    attempt.putClass(stringIDToTypeID("imageStackPlugin"), charIDToTypeID(codes[j]));
                    attempt.putString(charIDToTypeID("Nm  "), labels[j]);
                    action("applyImageStackPluginRenderer", attempt);
                    capture(codes[j]);
                } catch (e) { response.errors.push({code:codes[j], error:failure(e)}); }
            }
            if (response.files.length > 2) {
                action("imageStackConvertSmartObject", new ActionDescriptor());
                capture("none");
            }
        } catch (e) { response.error = failure(e); }
        finally { try { close(d); } catch (ce) { response.closeError = failure(ce); } }
        return response;
    }

    // Build a new control file in Photoshop as an independent source for
    // the reverse direction. No clipboard, foreground color or ruler changes.
    function origin() {
        var d = null, marker, label, red, dest = file(replies, "origin.psd"), response = {file:"origin.psd"};
        function px(n) { return new UnitValue(n, "px"); }
        try {
            var count = app.documents.length;
            d = app.documents.add(px(312), px(192), 72, "PhotoSuper Origin", NewDocumentMode.RGB, DocumentFill.TRANSPARENT);
            check(app.documents.length === count + 1, "Independent control creation failed.");
            guard(d);
            marker = d.activeLayer;
            marker.name = "OriginTarget";
            red = new SolidColor();
            red.rgb.red = 221; red.rgb.green = 102; red.rgb.blue = 60;
            d.selection.select([[px(24),px(28)],[px(287),px(28)],[px(287),px(162)],[px(24),px(162)]]);
            d.selection.fill(red);
            d.selection.deselect();
            label = d.artLayers.add();
            label.kind = LayerKind.TEXT;
            label.textItem.size = new UnitValue(23, "pt");
            label.textItem.position = [px(43),px(99)];
            label.textItem.contents = "Origin";
            label.name = "TypeTarget";
            var white = new SolidColor();
            white.rgb.red = 255; white.rgb.green = 255; white.rgb.blue = 255;
            label.textItem.color = white;
            d.layerComps.add("Default", "Native control", true, true, true);
            // A document-only probe for Adobe's measurement scale resource.
            response.calibrated = maybe(function () {
                d.measurementScale.pixelLength = 25;
                d.measurementScale.logicalLength = 10;
                d.measurementScale.logicalUnits = "mm";
                return true;
            });
            saveCopy(d, dest);
            response.savedBytes = dest.length;
            close(d); d = null;
            d = openCopy(dest);
            response.after = inspect(d);
            if (response.calibrated) response.measurement = maybe(function () {
                return {pixelLength:d.measurementScale.pixelLength, logicalLength:d.measurementScale.logicalLength,
                        logicalUnits:d.measurementScale.logicalUnits};
            });
            check(find(d.layers, "OriginTarget") && find(d.layers, "TypeTarget"), "Control file changed on save.");
            response.reopened = true;
        } catch (e) { response.error = failure(e); }
        finally { try { close(d); } catch (ce) { response.closeError = failure(ce); } }
        return response;
    }

    try {
        remember();
        var specs = loadSuite();
        var destRoot = new Folder(root.fullName + "/output");
        if (!destRoot.exists) check(destRoot.create(), "Cannot create output.");
        check(!destRoot.alias, "Output must be a local directory.");
        out = mkdir(destRoot, "run-" + (new Date()).getTime() + "-" + Math.floor(Math.random() * 100000));
        inputs = mkdir(out, "inputs");
        replies = mkdir(out, "saved");
        previews = mkdir(out, "png");
        checkpoints = mkdir(out, "checks");
        var report = {
            schema: 1, phase: phase, photoshop: String(app.version), system: String(Folder.fs),
            progress: "finished", rows: [], completeEdits: 0, structureDifferences: 0, unverified: 0
        };
        var i, result, caseList = [];
        for (i = 0; i < specs.length; i++) caseList.push({file: specs[i].file, adler: specs[i].adler});
        write(file(checkpoints, "session.json"), { schema: 1, phase: phase, photoshop: report.photoshop, system: report.system, expected: caseList });
        if (phase === "outbound") {
            report.origin = origin();
            write(file(checkpoints, "origin.json"), report.origin);
            report.stacks = stackOrigins();
            write(file(checkpoints, "native-stacks.json"), report.stacks);
        }
        for (i = 0; i < specs.length; i++) {
            result = test(specs[i]);
            report.rows.push(result);
            if (result.steps.resume && !result.error && !result.closeError) report.completeEdits++;
            if (result.differences.length) report.structureDifferences++;
            if (result.unchecked.length) report.unverified++;
            write(file(checkpoints, specs[i].file + ".json"), result);
        }
        write(file(out, "report.json"), report);
        alert("PhotoSuper  |  " + phase + "\n完成编辑与重开  " + report.completeEdits + " / " + specs.length +
              "\n结构有差异  " + report.structureDifferences + "    需人工核对  " + report.unverified +
              (report.origin && !report.origin.reopened ? "\nPhotoshop 原生对照稿未完成" : "") +
              "\n请将本次结果目录放入本地验收页，继续查看像素差异。\n" + out.fsName);
    } catch (e) {
        alert("PhotoSuper 验收已停止。\n" + String(e) + (out ? "\n" + out.fsName : ""));
    } finally {
        if (original) try { app.activeDocument = original; } catch (ignore) {}
    }
}());
