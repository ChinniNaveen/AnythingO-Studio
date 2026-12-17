// Deterministic motion & sketch helpers for AnythingO Studio cut_add_animation & shorts-kit.
// MotionKit v1.1.0: closed-form damped harmonic springs, analytical spring superposition (follow/stretch presets),
// window.CAMPAIGN (3 hooks x 2 formats x 3 languages) manifest resolution, anime.js seek timeline, and seeded Rough.js.
// Requires zero timers / zero requestAnimationFrame: every helper is a pure function of time t (seconds).
// Optional vendored libs (load before this file): vendor/anime.min.js (MIT), vendor/rough.js (MIT).
(function (global) {
  'use strict';

  function clamp01(x) {
    return x < 0 ? 0 : x > 1 ? 1 : x;
  }

  var SPRING_PRESETS = Object.freeze({
    follow: Object.freeze({ stiffness: 220, damping: 20 }),
    stretch: Object.freeze({
      lead: Object.freeze({ stiffness: 320, damping: 24 }),
      trail: Object.freeze({ stiffness: 170, damping: 20 }),
    }),
    snappy: Object.freeze({ stiffness: 380, damping: 26 }),
    gentle: Object.freeze({ stiffness: 140, damping: 18 }),
    bouncy: Object.freeze({ stiffness: 260, damping: 14 }),
  });

  var CAMPAIGN_FORMATS = Object.freeze({
    '9:16': Object.freeze({ id: '9:16', label: 'Vertical', width: 1080, height: 1920 }),
    '16:9': Object.freeze({ id: '16:9', label: 'Wide', width: 1920, height: 1080 }),
  });

  var CAMPAIGN_LANGUAGES = Object.freeze(['en', 'te', 'hi']);

  function resolveSpringParams(presetOrOpts) {
    if (typeof presetOrOpts === 'string' && Object.prototype.hasOwnProperty.call(SPRING_PRESETS, presetOrOpts)) {
      var p = SPRING_PRESETS[presetOrOpts];
      return p.lead ? p.lead : p;
    }
    if (presetOrOpts && typeof presetOrOpts === 'object') {
      return {
        stiffness: Number(presetOrOpts.stiffness) > 0 ? Number(presetOrOpts.stiffness) : 220,
        damping: Number(presetOrOpts.damping) > 0 ? Number(presetOrOpts.damping) : 20,
      };
    }
    return SPRING_PRESETS.follow;
  }

  /**
   * Closed-form damped spring step (0 -> 1) starting at t0.
   * Evaluable at any arbitrary t with zero frame-to-frame state.
   */
  function springStep(t, t0, stiffness, damping) {
    var dt = t - (t0 || 0);
    if (dt <= 0) return 0;
    var k = stiffness || 220;
    var c = damping || 20;
    var w0 = Math.sqrt(k);
    var zeta = c / (2 * w0);
    if (zeta < 1) {
      var wd = w0 * Math.sqrt(1 - zeta * zeta);
      var env = Math.exp(-zeta * w0 * dt);
      return 1 - env * (Math.cos(wd * dt) + (zeta * w0 / wd) * Math.sin(wd * dt));
    }
    if (Math.abs(zeta - 1) < 1e-6) {
      return 1 - Math.exp(-w0 * dt) * (1 + w0 * dt);
    }
    var r1 = -w0 * (zeta - Math.sqrt(zeta * zeta - 1));
    var r2 = -w0 * (zeta + Math.sqrt(zeta * zeta - 1));
    return 1 - (r2 * Math.exp(r1 * dt) - r1 * Math.exp(r2 * dt)) / (r2 - r1);
  }

  /**
   * Analytical linear superposition of damped harmonic spring steps:
   *   x(t) = initial + sum_i delta_i * springStep(t, t_i, k_i, c_i)
   * Pure function of time t with zero frame-to-frame state; safe for arbitrary seek(t).
   */
  function springSuperpose(t, impulses, presetOrOpts, initial) {
    var base = resolveSpringParams(presetOrOpts);
    var acc = Number(initial) || 0;
    if (!Array.isArray(impulses) || !impulses.length) return acc;
    for (var i = 0; i < impulses.length; i += 1) {
      var imp = impulses[i];
      if (!imp) continue;
      var t0 = Number(imp.t != null ? imp.t : imp.t0) || 0;
      if (t <= t0) continue;
      var delta = Number(imp.delta) || 0;
      if (delta === 0) continue;
      var k = Number(imp.stiffness) > 0 ? Number(imp.stiffness) : base.stiffness;
      var c = Number(imp.damping) > 0 ? Number(imp.damping) : base.damping;
      acc += delta * springStep(t, t0, k, c);
    }
    return acc;
  }

  /**
   * Follows a sequence of `{ t, value }` keyframes via superposed damped harmonic springs.
   * Defaults to the `follow` preset ({ stiffness: 220, damping: 20 }).
   */
  function springFollow(t, keyframes, presetOrOpts) {
    if (!Array.isArray(keyframes) || !keyframes.length) return 0;
    var sorted = keyframes.slice().sort(function (a, b) {
      return (Number(a.t) || 0) - (Number(b.t) || 0);
    });
    var initial = Number(sorted[0].value) || 0;
    if (sorted.length === 1 || t <= (Number(sorted[0].t) || 0)) return initial;
    var impulses = [];
    for (var i = 1; i < sorted.length; i += 1) {
      var prev = Number(sorted[i - 1].value) || 0;
      var next = Number(sorted[i].value) || 0;
      impulses.push({
        t: Number(sorted[i].t) || 0,
        delta: next - prev,
        stiffness: sorted[i].stiffness,
        damping: sorted[i].damping,
      });
    }
    return springSuperpose(t, impulses, presetOrOpts || 'follow', initial);
  }

  /**
   * Two-edge highlight box (leading edge stiffer than trailing edge so pills stretch and settle).
   */
  function twoEdgeRect(t, t0, fromX, fromW, toX, toW) {
    var movingRight = toX >= fromX;
    var lead = springStep(t, t0, SPRING_PRESETS.stretch.lead.stiffness, SPRING_PRESETS.stretch.lead.damping);
    var trail = springStep(t, t0, SPRING_PRESETS.stretch.trail.stiffness, SPRING_PRESETS.stretch.trail.damping);
    var pLeft = movingRight ? trail : lead;
    var pRight = movingRight ? lead : trail;
    var left = fromX + (toX - fromX) * pLeft;
    var right = (fromX + fromW) + ((toX + toW) - (fromX + fromW)) * pRight;
    return { x: left, w: Math.max(2, right - left) };
  }

  /**
   * Multi-keyframe superposed stretch highlight box (`stretch` preset):
   * Given `[{ t, x, w }, ...]`, leading edge tracks with stiffer spring than trailing edge across all transitions.
   */
  function springStretchRect(t, keyframes, opts) {
    if (!Array.isArray(keyframes) || !keyframes.length) return { x: 0, w: 2 };
    var sorted = keyframes.slice().sort(function (a, b) {
      return (Number(a.t) || 0) - (Number(b.t) || 0);
    });
    var leadCfg = (opts && opts.lead) ? resolveSpringParams(opts.lead) : SPRING_PRESETS.stretch.lead;
    var trailCfg = (opts && opts.trail) ? resolveSpringParams(opts.trail) : SPRING_PRESETS.stretch.trail;
    var x0 = Number(sorted[0].x) || 0;
    var r0 = x0 + Math.max(2, Number(sorted[0].w) || 2);
    if (sorted.length === 1 || t <= (Number(sorted[0].t) || 0)) {
      return { x: x0, w: Math.max(2, r0 - x0) };
    }
    var leftImpulses = [];
    var rightImpulses = [];
    for (var i = 1; i < sorted.length; i += 1) {
      var prevX = Number(sorted[i - 1].x) || 0;
      var prevR = prevX + Math.max(2, Number(sorted[i - 1].w) || 2);
      var nextX = Number(sorted[i].x) || 0;
      var nextR = nextX + Math.max(2, Number(sorted[i].w) || 2);
      var movingRight = nextX >= prevX;
      var leftSpring = movingRight ? trailCfg : leadCfg;
      var rightSpring = movingRight ? leadCfg : trailCfg;
      var ti = Number(sorted[i].t) || 0;
      leftImpulses.push({ t: ti, delta: nextX - prevX, stiffness: leftSpring.stiffness, damping: leftSpring.damping });
      rightImpulses.push({ t: ti, delta: nextR - prevR, stiffness: rightSpring.stiffness, damping: rightSpring.damping });
    }
    var left = springSuperpose(t, leftImpulses, trailCfg, x0);
    var right = springSuperpose(t, rightImpulses, leadCfg, r0);
    return { x: left, w: Math.max(2, right - left) };
  }

  function safeDecode(v) {
    try { return decodeURIComponent(v); } catch (_e) { return v; }
  }

  /**
   * Parses URL query string (?hook=h1&format=9:16&lang=te) without requiring URLSearchParams.
   */
  function parseQuery(searchStr) {
    var out = {};
    var s = String(searchStr || '').replace(/^\?/, '');
    if (!s) return out;
    var parts = s.split('&');
    for (var i = 0; i < parts.length; i += 1) {
      var eq = parts[i].indexOf('=');
      if (eq < 0) continue;
      var k = safeDecode(parts[i].slice(0, eq));
      var v = safeDecode(parts[i].slice(eq + 1));
      out[k] = v;
    }
    return out;
  }

  /**
   * Enumerates the deterministic Cartesian variant matrix for a window.CAMPAIGN manifest
   * (default 3 hooks x 2 formats x 3 languages = 18 variants).
   */
  function listCampaignVariants(manifestInput) {
    var m = manifestInput || global.CAMPAIGN || {};
    var hooks = Array.isArray(m.hooks) && m.hooks.length
      ? m.hooks
      : [{ id: 'hook-1', text: '' }];
    var formats = Array.isArray(m.formats) && m.formats.length
      ? m.formats
      : ['9:16', '16:9'];
    var languages = Array.isArray(m.languages) && m.languages.length
      ? m.languages
      : ['en', 'te', 'hi'];

    var list = [];
    for (var hi = 0; hi < hooks.length; hi += 1) {
      var hook = hooks[hi];
      var hookId = typeof hook === 'string' ? ('hook-' + (hi + 1)) : String(hook.id || ('hook-' + (hi + 1)));
      for (var fi = 0; fi < formats.length; fi += 1) {
        var fmtRaw = formats[fi];
        var fmtId = typeof fmtRaw === 'string' ? fmtRaw : String(fmtRaw.id || '9:16');
        var fmtDef = CAMPAIGN_FORMATS[fmtId] || (typeof fmtRaw === 'object' ? fmtRaw : CAMPAIGN_FORMATS['9:16']);
        for (var li = 0; li < languages.length; li += 1) {
          var lang = String(languages[li] || 'en').toLowerCase();
          list.push({
            hookId: hookId,
            format: fmtId,
            lang: lang,
            width: Number(fmtDef.width) || 1080,
            height: Number(fmtDef.height) || 1920,
            variantKey: hookId + '__' + fmtId.replace(':', 'x') + '__' + lang,
          });
        }
      }
    }
    return list;
  }

  /**
   * Resolves the active campaign variant from window.CAMPAIGN (or passed manifest)
   * using explicit selector `{ hookId, format, lang }` or URL query parameters.
   */
  function resolveCampaignVariant(manifestInput, selector) {
    var m = manifestInput || global.CAMPAIGN || {};
    var q = (global.location && global.location.search) ? parseQuery(global.location.search) : {};
    var sel = selector || {};
    var hooks = Array.isArray(m.hooks) && m.hooks.length ? m.hooks : [{ id: 'hook-1', text: '' }];
    var formats = Array.isArray(m.formats) && m.formats.length ? m.formats : ['9:16', '16:9'];
    var languages = Array.isArray(m.languages) && m.languages.length ? m.languages : ['en', 'te', 'hi'];

    var wantedHook = sel.hookId || sel.hook || q.hook || m.activeHook || '';
    var wantedFormat = sel.format || q.format || m.activeFormat || '';
    var wantedLang = String(sel.lang || q.lang || m.activeLang || '').toLowerCase();

    var hookObj = hooks[0];
    var hookIdx = 0;
    for (var i = 0; i < hooks.length; i += 1) {
      var h = hooks[i];
      var hid = typeof h === 'string' ? ('hook-' + (i + 1)) : String(h.id || ('hook-' + (i + 1)));
      if (wantedHook && hid === wantedHook) {
        hookObj = h;
        hookIdx = i;
        break;
      }
    }
    var fallbackHookId = 'hook-' + (hookIdx + 1);
    var hookId = typeof hookObj === 'string' ? fallbackHookId : String(hookObj.id || fallbackHookId);

    var fmtRaw = formats[0];
    var fmtId = typeof fmtRaw === 'string' ? fmtRaw : String(fmtRaw.id || '9:16');
    for (var j = 0; j < formats.length; j += 1) {
      var f = formats[j];
      var fid = typeof f === 'string' ? f : String(f.id || '9:16');
      if (wantedFormat && fid === wantedFormat) {
        fmtRaw = f;
        fmtId = fid;
        break;
      }
    }
    var fmtDef = CAMPAIGN_FORMATS[fmtId] || (fmtRaw && typeof fmtRaw === 'object' ? fmtRaw : CAMPAIGN_FORMATS['9:16']);

    var lang = String(languages[0] || 'en').toLowerCase();
    for (var k = 0; k < languages.length; k += 1) {
      var l = String(languages[k] || '').toLowerCase();
      if (wantedLang && l === wantedLang) {
        lang = l;
        break;
      }
    }

    var text = '';
    if (typeof hookObj === 'string') {
      text = hookObj;
    } else if (hookObj && typeof hookObj === 'object') {
      if (hookObj.localized && typeof hookObj.localized === 'object' && hookObj.localized[lang]) {
        text = String(hookObj.localized[lang]);
      } else if (hookObj[lang] && typeof hookObj[lang] === 'string') {
        text = hookObj[lang];
      } else {
        text = String(hookObj.text || '');
      }
    }

    return {
      campaignId: String(m.id || m.slug || 'campaign'),
      hookId: hookId,
      hook: hookObj,
      text: text,
      format: fmtId,
      lang: lang,
      width: Number(fmtDef.width) || 1080,
      height: Number(fmtDef.height) || 1920,
      variantKey: hookId + '__' + fmtId.replace(':', 'x') + '__' + lang,
      utm: m.utm && typeof m.utm === 'object' ? m.utm : null,
    };
  }

  /**
   * Deterministic anime.js timeline wrapper driven strictly by seconds via .at(tSec).
   */
  function createSeekTimeline(steps) {
    if (typeof global.anime !== 'function') {
      throw new Error('MotionKit.createSeekTimeline requires vendor/anime.min.js loaded first.');
    }
    var tl = global.anime.timeline({ autoplay: false });
    (steps || []).forEach(function (step) {
      var cfg = {};
      for (var k in step) {
        if (!Object.prototype.hasOwnProperty.call(step, k) || k === 'offset') continue;
        cfg[k] = step[k];
      }
      if (typeof cfg.duration === 'number' && cfg.duration <= 60) {
        cfg.duration = Math.round(cfg.duration * 1000);
      }
      if (typeof cfg.delay === 'number' && cfg.delay <= 60) {
        cfg.delay = Math.round(cfg.delay * 1000);
      }
      if (typeof step.offset === 'number') {
        tl.add(cfg, Math.round(step.offset * 1000));
      } else {
        tl.add(cfg);
      }
    });
    return {
      raw: tl,
      at: function (tSec) {
        var ms = Math.max(0, (Number(tSec) || 0) * 1000);
        tl.seek(ms);
        return tl;
      },
    };
  }

  /**
   * Deterministic Rough.js canvas wrapper: injects a fixed seed on every draw call
   * so hand-drawn strokes never jitter randomly across seek(t) frames.
   */
  function createRough(canvas, defaultSeed) {
    if (!global.rough || typeof global.rough.canvas !== 'function') {
      throw new Error('MotionKit.createRough requires vendor/rough.js loaded first.');
    }
    var rc = global.rough.canvas(canvas);
    var baseSeed = (typeof defaultSeed === 'number' && defaultSeed > 0) ? Math.floor(defaultSeed) : 42;

    function withSeed(opts, fallbackOffset) {
      var out = {};
      if (opts) {
        for (var k in opts) {
          if (Object.prototype.hasOwnProperty.call(opts, k)) out[k] = opts[k];
        }
      }
      if (typeof out.seed !== 'number') {
        out.seed = baseSeed + (fallbackOffset || 0);
      }
      return out;
    }

    return {
      raw: rc,
      rectangle: function (x, y, w, h, opts) { return rc.rectangle(x, y, w, h, withSeed(opts, 1)); },
      circle: function (x, y, d, opts) { return rc.circle(x, y, d, withSeed(opts, 2)); },
      ellipse: function (x, y, w, h, opts) { return rc.ellipse(x, y, w, h, withSeed(opts, 3)); },
      line: function (x1, y1, x2, y2, opts) { return rc.line(x1, y1, x2, y2, withSeed(opts, 4)); },
      polygon: function (pts, opts) { return rc.polygon(pts, withSeed(opts, 5)); },
      linearPath: function (pts, opts) { return rc.linearPath(pts, withSeed(opts, 6)); },
      curve: function (pts, opts) { return rc.curve(pts, withSeed(opts, 7)); },
      path: function (d, opts) { return rc.path(d, withSeed(opts, 8)); },
    };
  }

  /**
   * Left-to-right clip reveal helper for sketch boxes, underlines, or callouts.
   */
  function withRevealClip(ctx, x, y, w, h, progress, drawFn) {
    var p = clamp01(progress);
    if (p <= 0) return;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w * p, h);
    ctx.clip();
    drawFn();
    ctx.restore();
  }

  global.MotionKit = {
    version: '1.1.0',
    SPRING_PRESETS: SPRING_PRESETS,
    CAMPAIGN_FORMATS: CAMPAIGN_FORMATS,
    CAMPAIGN_LANGUAGES: CAMPAIGN_LANGUAGES,
    clamp01: clamp01,
    springStep: springStep,
    springSuperpose: springSuperpose,
    springFollow: springFollow,
    twoEdgeRect: twoEdgeRect,
    springStretchRect: springStretchRect,
    listCampaignVariants: listCampaignVariants,
    resolveCampaignVariant: resolveCampaignVariant,
    createSeekTimeline: createSeekTimeline,
    createRough: createRough,
    withRevealClip: withRevealClip,
  };
})(window);
