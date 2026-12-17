#target photoshop
// Supplemental, synthetic-only checks. Select the return run's saved directory.
// Every write is a new copy except the temporary embedded document opened by Photoshop.
(function () {
    var s = stringIDToTypeID, d = null;
    var log = ["Photoshop " + app.version], prev = app.displayDialogs;
    if (app.documents.length) {
        alert("请先关闭其他文档。此测试仅用于返回包生成的合成稿。");
        return;
    }
    var input = Folder.selectDialog("选择第二轮 run-… 目录中的 saved 文件夹，仅限 PhotoSuper 合成稿");
    if (!input) return;
    var output = new Folder(input.parent.fullName + "/native-edits-" + new Date().getTime());
    function check(value, why) {
        if (!value) throw new Error(why);
    }
    function find(layers, name) {
        for (var i = 0; i < layers.length; i++) {
            var layer = layers[i];
            if (layer.name === name) return layer;
            if (layer.typename === "LayerSet") {
                var sub = find(layer.layers, name);
                if (sub) return sub;
            }
        }
    }
    function finish() {
        if (d && app.documents.length && app.activeDocument.id === d.id)
            d.close(SaveOptions.DONOTSAVECHANGES);
        d = null;
    }
    function desc() { return executeActionGet(target("layer")); }
    function target(kind) {
        var ref = new ActionReference();
        ref.putEnumerated(s(kind), s("ordinal"), s("targetEnum"));
        return ref;
    }
    function setObject(kind, type, value) {
        var action = new ActionDescriptor();
        action.putReference(s("null"), target(kind));
        action.putObject(s("to"), s(type), value);
        executeAction(s("set"), action, DialogModes.NO);
    }

    function cycle(name, layer, edit) {
        check(app.documents.length === 0, "Another document is open");
        var board = name === "artboards";
        var source = new File(input.fullName + "/" + name + (board ? ".psb" : ".psd"));
        var file = new File(output.fullName + "/" + name + ".psd");
        check(source.exists && !source.alias && !file.exists, "Missing source or file already exists");
        try {
            d = app.open(source);
            check(d.width.as("px") === (board ? 506 : 312) && d.height.as("px") === (board ? 216 : 192) &&
                find(d.layers, "PS-Verified") && find(d.layers, "ReturnStripe"), "Unexpected input");
            d.activeLayer = find(d.layers, layer);
            edit(false);
            var opts = new PhotoshopSaveOptions();
            opts.layers = true;
            opts.alphaChannels = true;
            d.saveAs(file, opts, true, Extension.LOWERCASE);
            finish();
            d = app.open(file);
            d.activeLayer = find(d.layers, layer);
            edit(true);
            log.push("PASS " + name);
        } catch (e) {
            throw new Error(name + " (" + e.line + ") " + e.message);
        } finally {
            finish();
        }
    }
    function curveY() {
        var v = desc().getList(s("adjustment")).getObjectValue(0);
        var list = v.getList(s("adjustment"));
        var adj = list.getObjectValue(0);
        check(adj.getReference(s("channel")).getEnumeratedValue() === s("blue"), "curve channel");
        return adj.getList(s("curve")).getObjectValue(1).getDouble(s("vertical"));
    }
    function curve(reopened) {
        check(curveY() === (reopened ? 166 : 147), "blue curve value");
        var points = new ActionList(), channel = new ActionReference();
        var adjusted = new ActionDescriptor(), channels = new ActionList(), value = new ActionDescriptor();
        var coords = [[0, 18], [128, reopened ? 152 : 166], [255, 247]];
        for (var i = 0; i < coords.length; i++) {
            var pt = new ActionDescriptor();
            pt.putDouble(s("horizontal"), coords[i][0]);
            pt.putDouble(s("vertical"), coords[i][1]);
            points.putObject(s("paint"), pt);
        }
        channel.putEnumerated(s("channel"), s("channel"), s("blue"));
        adjusted.putReference(s("channel"), channel);
        adjusted.putList(s("curve"), points);
        channels.putObject(s("curvesAdjustment"), adjusted);
        value.putList(s("adjustment"), channels);
        setObject("adjustmentLayer", "curves", value);
        check(curveY() === coords[1][1], "edited curve value");
    }
    function masks(reopened) {
        var v = desc(), change = new ActionDescriptor();
        check(v.getBoolean(s("hasUserMask")) && v.getBoolean(s("hasVectorMask")), "both masks");
        check(v.getBoolean(s("vectorMaskEnabled")) === !reopened, "vector mask state");
        check(v.getInteger(s("userMaskDensity")) === (reopened ? 204 : 255), "pixel mask density");
        check(d.channels.length === 4, "extra channel");
        var alpha = d.channels[3];
        if (reopened) check(alpha.name === "Native Alpha", "saved alpha name");
        alpha.name = reopened ? "Edited Alpha" : "Native Alpha";
        change.putInteger(s("userMaskDensity"), reopened ? 60 : 80);
        setObject("layer", "layer", change);
        change = new ActionDescriptor();
        change.putBoolean(s("vectorMaskEnabled"), reopened);
        setObject("layer", "layer", change);
        check(desc().getInteger(s("userMaskDensity")) === (reopened ? 153 : 204), "new density");
        check(desc().getBoolean(s("vectorMaskEnabled")) === reopened, "changed vector mask state");
    }
    function styles(reopened) {
        var fx = desc().getObjectValue(s("layerEffects"));
        var list = fx.getList(s("frameFXMulti")), replacement = new ActionList();
        check(fx.getList(s("dropShadowMulti")).count === 2 && list.count === 2, "multi effects");
        check(list.getObjectValue(0).getUnitDoubleValue(s("size")) === 3, "first stroke");
        var stroke = list.getObjectValue(1);
        check(stroke.getUnitDoubleValue(s("size")) === (reopened ? 9 : 8), "second stroke");
        stroke.putUnitDouble(s("size"), s("pixelsUnit"), reopened ? 10 : 9);
        replacement.putObject(s("frameFX"), list.getObjectValue(0));
        replacement.putObject(s("frameFX"), stroke);
        fx.putList(s("frameFXMulti"), replacement);
        var ref = new ActionReference(), action = new ActionDescriptor();
        ref.putProperty(s("property"), s("layerEffects"));
        ref.putEnumerated(s("layer"), s("ordinal"), s("targetEnum"));
        action.putReference(s("null"), ref);
        action.putObject(s("to"), s("layerEffects"), fx);
        executeAction(s("set"), action, DialogModes.NO);
        var second = desc().getObjectValue(s("layerEffects")).getList(s("frameFXMulti")).getObjectValue(1);
        check(second.getUnitDoubleValue(s("size")) === (reopened ? 10 : 9), "edited stroke");
    }
    function embedded(reopened) {
        var smart = desc().getObjectValue(s("smartObject"));
        check(!smart.getBoolean(s("linked")) && smart.getString(s("fileReference")) === "MaskedInset.psd", "expected embedded PSD");
        check(app.documents.length === 1, "close other documents");
        executeAction(s("placedLayerEditContents"), undefined, DialogModes.NO);
        check(app.documents.length === 2 && app.activeDocument.id !== d.id, "embedded contents did not open");
        var child = app.activeDocument;
        try {
            var patch = find(child.layers, reopened ? "NativePatch" : "PatchReturn");
            check(patch && child.layers.length === 4, "missing embedded patch");
            if (reopened) check(Math.abs(patch.opacity - 60) < 0.1, "embedded opacity");
            patch.name = reopened ? "Edited twice" : "NativePatch";
            patch.opacity = reopened ? 40 : 60;
            check(Math.abs(patch.opacity - (reopened ? 40 : 60)) < 0.1, "changed child opacity");
            if (!reopened) child.save();
        } finally {
            child.close(SaveOptions.DONOTSAVECHANGES);
        }
        check(app.activeDocument.id === d.id && d.activeLayer.kind === LayerKind.SMARTOBJECT, "smart parent");
    }
    function comps(reopened) {
        check(d.layerComps.length === 2, "expected two layer comps");
        check(d.layerComps[1].name === (reopened ? "Native Alt" : "Alternate"), "comp name");
        d.layerComps[0].apply();
        var a = find(d.layers, "Surface");
        var first = a.visible + " " + a.opacity + " " + a.bounds[0].as("px") + " " + find(d.layers, "Highlight").visible;
        d.layerComps[1].apply();
        var next = a.visible + " " + a.opacity + " " + a.bounds[0].as("px") + " " + find(d.layers, "Highlight").visible;
        check(first !== next, "comp changed artwork");
        d.layerComps[1].name = reopened ? "Edited again" : "Native Alt";
        check(d.layerComps[1].name === (reopened ? "Edited again" : "Native Alt"), "renamed comp");
    }
    function blurRadius() {
        var fx = desc().getObjectValue(s("smartObject")).getList(s("filterFX"));
        check(fx.count === 1 && fx.getObjectValue(0).getObjectType(s("filter")) === s("gaussianBlur"), "Gaussian blur");
        return fx.getObjectValue(0).getObjectValue(s("filter")).getUnitDoubleValue(s("radius"));
    }
    function filterEdit(reopened) {
        check(Math.abs(blurRadius() - (reopened ? 2.4 : 1.6)) < 0.01, "saved blur radius");
        var ref = new ActionReference(), action = new ActionDescriptor();
        ref.putIndex(s("filterFX"), 1);
        ref.putEnumerated(s("layer"), s("ordinal"), s("targetEnum"));
        action.putReference(s("null"), ref);
        var filter = new ActionDescriptor(), value = new ActionDescriptor();
        filter.putUnitDouble(s("radius"), s("pixelsUnit"), reopened ? 3.1 : 2.4);
        value.putObject(s("filter"), s("gaussianBlur"), filter);
        action.putObject(s("filterFX"), s("filterFX"), value);
        executeAction(s("set"), action, DialogModes.NO);
        check(Math.abs(blurRadius() - (reopened ? 3.1 : 2.4)) < 0.01, "new blur radius");
    }
    function boardEdit(reopened) {
        var board = desc();
        check(board.getBoolean(s("artboardEnabled")) && d.layerSets.length === 2, "artboard groups");
        var twin = find(d.activeLayer.layers, "Twin");
        check(twin && (!reopened || Math.abs(twin.opacity - 60) < 0.1), "artboard contents");
        twin.opacity = reopened ? 40 : 60;
        check(Math.abs(twin.opacity - (reopened ? 40 : 60)) < 0.1, "artboard opacity");
    }

    try {
        check(input.name === "saved" && new File(input.parent.fullName + "/report.json").exists,
            "Select the saved directory in a complete return run");
        check(!output.exists && output.create(), "Cannot create a new output folder");
        app.displayDialogs = DialogModes.NO;
        cycle("adjustments", "Curve", curve);
        cycle("masks", "Surface", masks);
        cycle("multi-style", "StyleTarget", styles);
        cycle("region-alpha", "MaskedInset", embedded);
        cycle("embedded", "SmartTarget", filterEdit);
        cycle("comps", "Surface", comps);
        cycle("artboards", "Tall", boardEdit);
        log.push(output.fsName);
    } catch (e) {
        log.push("FAIL " + e.message);
    } finally {
        app.displayDialogs = prev;
    }
    alert(log.join("\n"));
})();
