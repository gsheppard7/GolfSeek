import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { once } from "node:events";
import { setTimeout as wait } from "node:timers/promises";
const work = mkdtempSync(tmpdir() + "/golfseek-check-");
const server = spawn(
  process.env.PYTHON || ".venv/bin/python",
  [
    "-u",
    "-c",
    `
from pathlib import Path
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import sys,runpy
from golfseek import localize, play_server
localize.finds_path=lambda _: Path(sys.argv[1]) / "finds.json"
split=runpy.run_path("tests/fixtures/browser-split.py")["split"]
original=play_server.find_response
def search(runtime, body):
    result=original(runtime, body)
    return split(result,runtime,body) if body.get("test_split") else result
play_server.find_response=search
from golfseek.play_server import CourseRuntime, make_handler
class Local(make_handler(CourseRuntime(Path.cwd(), "sand-ridge")), SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.path.startswith("/api/"):
            return super().do_GET()
        self.directory=str(Path.cwd() / "viewer/dist")
        SimpleHTTPRequestHandler.do_GET(self)
    def do_POST(self):
        if self.path in ('/api/find','/api/cloud','/api/compare','/api/simulate-hole','/api/simulate-shot','/api/find/confirm','/api/strategy','/api/strategy-zones'):
            return super().do_POST()
        self.send_error(403)
ThreadingHTTPServer.request_queue_size=64
server=ThreadingHTTPServer(("127.0.0.1",0), Local)
print(server.server_port)
server.serve_forever()
`,
    work,
  ],
  { stdio: ["ignore", "pipe", "inherit"] },
);
let chrome;
const errors = [];
try {
  const port = String((await once(server.stdout, "data"))[0]).trim();
  const url = "http://127.0.0.1:" + port + "/";
  console.log(url, work);
  chrome = spawn(
    process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    [
      "--headless=new",
      "--user-data-dir=" + work,
      "--disable-background-networking",
      "--disable-sync",
      "--no-first-run",
      "--no-default-browser-check",
      "--remote-debugging-pipe",
      "--window-size=1440,960",
      "--enable-unsafe-swiftshader",
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] },
  );
  let count = 0,
    buf = "",
    sessionId;
  const reqs = new Map();
  chrome.stdio[4].on("data", (d) => {
    buf += d.toString();
    let n;
    while ((n = buf.indexOf("\0")) >= 0) {
      const msg = JSON.parse(buf.slice(0, n));
      buf = buf.slice(n + 1);
      if (msg.id) {
        reqs.get(msg.id)?.(msg);
        reqs.delete(msg.id);
      }
      if (msg.method === "Network.loadingFailed" && !msg.params.canceled) console.error(msg.params.errorText);
      if (msg.method === "Runtime.exceptionThrown") errors.push(msg.params.exceptionDetails.exception?.description);
    }
  });
  async function call(method, params = {}) {
    const id = ++count;
    const p = new Promise((resolve) => reqs.set(id, resolve));
    chrome.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + "\0");
    const timeout = setTimeout(() => reqs.get(id)?.({ error: { message: "Chrome timed out on " + method } }), 30000);
    const r = await p;
    clearTimeout(timeout);
    if (r.error) throw Error(r.error.message);
    return r.result;
  }
  async function evaluate(expression) {
    const r = await call("Runtime.evaluate", { expression, returnByValue: true });
    if (r.exceptionDetails) throw Error(r.exceptionDetails.exception.description);
    return r.result.value;
  }
  async function until(expr) {
    for (let i = 0; i < 120; i++) {
      if (await evaluate("Boolean(" + expr + ")")) return;
      await wait(250);
    }
    throw Error("Timeout " + expr + " " + (await evaluate("document.body.innerText.slice(0,1500)")));
  }
  const { targetId } = await call("Target.createTarget", { url: "about:blank" });
  sessionId = (await call("Target.attachToTarget", { targetId, flatten: true })).sessionId;
  await call("Runtime.enable");
  await call("Network.enable");
  await call("Page.enable");
  await call("Page.addScriptToEvaluateOnNewDocument", {
    source: `
window.perf={frames:[],calls:[],draws:0};
for(const key of ['drawArrays','drawElements','drawElementsInstanced','drawArraysInstanced']){
 const orig=WebGL2RenderingContext.prototype[key];
 WebGL2RenderingContext.prototype[key]=function(...args){
   perf.draws++;
   if(!perf.first) perf.first=performance.now();
   return orig.apply(this,args);
 }
}
let previous=0;
function frame(t){
 if(perf.draws>0){perf.calls.push(perf.draws);perf.frames.push(t-previous)}
 previous=t;perf.draws=0;requestAnimationFrame(frame)
}
requestAnimationFrame(frame);
window.measure=()=>{const median=xs=>xs.slice(-12).sort((a,b)=>a-b)[Math.floor(Math.min(12,xs.length)/2)];
return {draws:median(perf.calls),frameMs:median(perf.frames),firstDrawMs:perf.first,
resources:performance.getEntriesByType('resource').filter(r=>/\\.(js|png|bin)$/.test(r.name)).map(r=>[r.name.split('/').pop(),r.decodedBodySize,Math.round(r.responseEnd)])}};
window.button=t=>Array.from(document.querySelectorAll("button")).find(b=>b.textContent.trim()===t);
window.clickText=t=>button(t).click();
window.realFetch=window.fetch.bind(window);
window.fetch=(url,opts)=>{
 if(url===window.dropOnce){
  window.dropOnce=null;
  return Promise.reject(new TypeError("Test connection loss"));
 }
 if(url===window.failOnce){
  window.failOnce=null;
  return Promise.resolve(Response.json({message:"Test rejection"},{status:400}));
 }
 if(url==="/api/find"&&window.split){
   opts={...opts,body:JSON.stringify({...JSON.parse(opts.body),test_split:true})};
 }
 return realFetch(url,opts);
};
window.choose=(sel,v)=>{sel.value=v;sel.dispatchEvent(new Event('change',{bubbles:true}))};
window.mode=v=>choose(document.querySelector('option[value=finder]').parentElement,v);
`,
  });
  async function pick(x = 0.5, y = 0.5) {
    const point = await evaluate(
      `(()=>{const r=document.querySelector('canvas').getBoundingClientRect();return {x:r.x+r.width*${x},y:r.y+r.height*${y}}})()`,
    );
    for (const type of ["mouseMoved", "mousePressed", "mouseReleased"])
      await call("Input.dispatchMouseEvent", { type, ...point, button: "left", clickCount: 1 });
  }
  async function resize(width, height) {
    await call("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
    await wait(400);
    assert.ok(
      await evaluate(
        "document.documentElement.scrollWidth<=window.innerWidth && document.querySelector('canvas').clientWidth>200",
      ),
    );
  }
  async function snap(name) {
    await wait(600);
    writeFileSync(
      work + "/" + name + ".png",
      Buffer.from((await call("Page.captureScreenshot", { format: "png" })).data, "base64"),
    );
  }
  console.log((await call("Browser.getVersion")).product);
  await call("Page.navigate", { url });
  await until(
    "window.perf?.first && document.body.innerText.includes('Simulation ready') && document.body.innerText.includes('Use tee')",
  );
  await wait(2400);
  console.log("Before", await evaluate("measure()"));
  assert.equal(
    await evaluate("performance.getEntriesByType('resource').some(r=>r.name.endsWith('hillshade.png'))"),
    false,
  );
  await evaluate("clickText('Use tee')");
  await wait(500);
  await snap("tee");
  await evaluate("clickText('Pick aim')");
  await wait(450);
  const line = await evaluate("document.querySelector('.readout').innerText");
  await pick(0.38, 0.62);
  await until(`document.querySelector('.readout').innerText!==${JSON.stringify(line)}`);
  await evaluate(
    "clickText('Pin');choose(document.querySelector('.finder select'),document.querySelector('.finder select').options[1].value)",
  );
  await wait(300);
  await evaluate("choose(document.querySelector('.finder select'),'driver')");
  await until("Array.from(document.querySelectorAll('button')).some(b=>b.textContent==='Search region'&&!b.disabled)");
  await evaluate("clickText('Search region')");
  await until("document.querySelector('.finder-bands')");
  await wait(3200);
  console.log("After", await evaluate("measure()"));
  await snap("finder");
  await evaluate("clickText('Dots')");
  await wait(1500);
  console.log("No dots", await evaluate("measure()"));
  await evaluate("clickText('Dots');clickText('Pick found ball')");
  await until("button('Save find').disabled");
  const launch = await evaluate("document.querySelector('.readout').innerText");
  await pick();
  await until("!button('Save find').disabled");
  await evaluate("window.failOnce='/api/find/confirm';clickText('Save find')");
  await until("document.body.innerText.includes('Test rejection')");
  await evaluate("clickText('Save find')");
  await until("document.body.innerText.includes('Find saved')");
  assert.equal(await evaluate("document.querySelector('.readout').innerText"), launch);
  const records = JSON.parse(readFileSync(work + "/finds.json", "utf8"));
  assert.equal(records.length, 1);
  assert.notEqual(records[0].request.easting, records[0].easting);
  assert.equal(records[0].request.club_id, "driver");
  await resize(390, 844);
  await snap("narrow");
  await evaluate("clickText('1×')");
  await snap("narrow2");
  await evaluate("window.split=true;clickText('Search region')");
  await until("document.querySelectorAll('.zone').length===2");
  await snap("split2");
  await evaluate("document.querySelectorAll('.zone')[1].click()");
  await until("document.querySelectorAll('.zone')[1].getAttribute('aria-pressed')==='true'");
  await evaluate("clickText('2×')");
  await snap("split1");
  await resize(1440, 960);
  await evaluate("clickText('Search region')");
  await until("document.querySelectorAll('.zone').length===2");
  await snap("split");
  await evaluate("clickText('1×')");
  await snap("splitDesktop2");
  await evaluate("window.failOnce='/api/find';clickText('Search region')");
  await until("document.body.innerText.includes('Test rejection')&&!document.querySelector('.zone')&&!button('Dots')");
  await evaluate("clickText('2×');clickText('Relief')");
  await until("performance.getEntriesByType('resource').some(r=>r.name.endsWith('hillshade.png'))");
  console.log("Deferred", await evaluate("measure().resources.slice(-1)"));
  await evaluate("clickText('Aerial'); mode('plan')");
  await until("button('Simulate hole') && !button('Simulate hole').disabled");
  await evaluate("clickText('Simulate hole')");
  await until(
    "document.querySelector('.median-mark') && document.querySelector('.drawer-outcomes') && document.querySelectorAll('.simulator .shot-jump').length > 1",
  );
  await snap("autoTee");
  await evaluate("document.querySelectorAll('.simulator .shot-jump')[1].click()");
  await until(
    "document.querySelector('.auto-pick')?.textContent.includes('Shot 2') && document.querySelector('.results-drawer h2')?.textContent.includes('Shot 2') && document.querySelector('.drawer-outcomes')",
  );
  await evaluate("document.querySelector('.auto-pick + details summary').click()");
  await until("document.querySelectorAll('.simulator .comparison tbody tr').length > 1");
  await snap("autoApproach");
  await resize(390, 844);
  await snap("autoNarrow");
  await resize(1440, 960);
  await evaluate("clickText('Simulate again')");
  await until(
    "document.querySelector('.auto-pick')?.textContent.includes('Shot 1') && document.querySelector('.drawer-outcomes') && !button('Cancel')",
  );
  await evaluate(
    "document.querySelector('.simulator details').open=true; const speedField=document.querySelector('.simulator input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(speedField,'2'); speedField.dispatchEvent(new Event('input',{bubbles:true}))",
  );
  await until(
    "!document.querySelector('.auto-pick') && !document.querySelector('.median-mark') && button('Simulate hole')",
  );
  await evaluate(
    "Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(speedField,'0'); speedField.dispatchEvent(new Event('input',{bubbles:true}))",
  );
  await evaluate("clickText('Auto shot')");
  await until("button('Simulate auto shot')?.disabled && document.querySelector('#shot-number').value==='2'");
  await evaluate("document.querySelector('[aria-label=\"Next shot number\"]').click()");
  await wait(400);
  await pick(0.51, 0.32);
  await until("button('Simulate auto shot') && !button('Simulate auto shot').disabled");
  await evaluate("clickText('Simulate auto shot')");
  await until(
    "document.querySelector('.auto-pick')?.textContent.includes('Shot 3') && document.querySelector('.drawer-outcomes') && document.querySelector('.next-shot')",
  );
  assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('.step-marker'),e=>e.textContent)"), ["3"]);
  await until(
    "document.querySelector('.results-drawer h2')?.textContent.includes('Shot 3') && document.body.innerText.includes('Projected hole score')",
  );
  await snap("autoShot");
  await resize(390, 844);
  await snap("autoShotNarrow");
  await evaluate("document.querySelector('.next-shot').click()");
  await until("Number(document.querySelector('#shot-number').value)>3 && !document.querySelector('.auto-pick')");
  await evaluate("clickText('Simulate auto shot')");
  await until("document.querySelector('.auto-pick') && document.querySelector('.drawer-outcomes')");
  await evaluate("clickText('Clear ball')");
  await until("button('Simulate auto shot')?.disabled && !document.querySelector('.median-mark')");
  await resize(1440, 960);
  await evaluate("clickText('Compare two plans')");
  await until("!document.querySelector('.median-mark') && document.querySelector('.plan-card')");
  await until("document.querySelector('.planner .primary:enabled')");
  await evaluate("document.querySelectorAll('.plan-card label:first-child select').forEach(s=>choose(s,'wood3'))");
  await evaluate("choose(document.querySelector('.plan-card select[aria-label]'),'pin')");
  await evaluate("clickText('Compare plans')");
  await until(
    "document.querySelector('.aim-target')?.textContent.includes('A target') && document.querySelector('.drawer-outcomes')",
  );
  await evaluate("document.querySelectorAll('.trial')[1].querySelector('.shot-jump').click()");
  await until(
    "document.querySelector('.aim-target')?.textContent.includes('B target · fairway') && document.querySelector('.drawer-outcomes')",
  );
  await evaluate("clickText('Zoom rests')");
  await snap("wood3");
  await evaluate("clickText('Fit hole');choose(document.querySelector('.trial select'),'6')");
  await until(
    "document.querySelector('.drop-label.active') && document.querySelector('.results-drawer').innerText.includes('+1')",
  );
  await snap("drop");
  await evaluate("document.querySelectorAll('.hole-rail li button')[11].click()");
  await until("document.querySelector('.planner .primary:enabled')");
  await evaluate("clickText('Compare plans')");
  await until("document.querySelector('.aim-warning')?.textContent.includes('Try a shorter club')");
  await evaluate("document.querySelectorAll('.hole-rail li button')[9].click()");
  await until("document.querySelector('.planner .primary:enabled')");
  await evaluate("clickText('Compare plans')");
  await until("document.querySelector('.verdict') && document.querySelector('.step-marker')");
  await until("document.querySelector('.map-toolbar').textContent.includes('Dots')");
  await until("document.querySelector('.risk-note') && document.querySelector('.comparison')");
  await snap("plans");
  await evaluate("document.querySelectorAll('.trial .shot-jump')[1].click()");
  await wait(600);
  await evaluate("clickText('▶ Replay')");
  await until("button('Stop') && document.querySelector('.drawer-outcomes')");
  await snap("replay");
  await evaluate("document.querySelector('svg[aria-label=\"Flight and terrain elevation\"]').parentElement.open=true");
  await until(
    "document.querySelector('svg[aria-label=\"Flight and terrain elevation\"]').getBoundingClientRect().width>0",
  );
  await evaluate("clickText('Stop');clickText('Zoom rests')");
  await snap("zoom");
  await resize(390, 844);
  await snap("planNarrow");
  await resize(1440, 960);
  await evaluate("document.querySelector('.plan-setup summary').click()");
  await until("document.querySelector('.putt-switch input').getBoundingClientRect().width>0");
  await evaluate("document.querySelector('.putt-switch input').click()");
  await until("!document.querySelector('.verdict')");
  await evaluate("clickText('Compare plans')");
  await until("Array.from(document.querySelectorAll('.shot-jump')).some(b=>b.textContent.includes('Putter'))");
  await evaluate(
    "Array.from(document.querySelectorAll('.shot-jump')).find(b=>b.textContent.includes('Putter')).click()",
  );
  await until(
    "document.querySelector('.results-drawer h2')?.textContent.includes('Putt') && document.querySelector('.drawer-outcomes')",
  );
  await evaluate("clickText('Zoom rests')");
  await wait(300);
  await evaluate("clickText('▶ Replay')");
  await snap("putt");

  // Course strategy. Each input change must clear the old zones before new ones arrive.
  const zonesReady = "document.querySelector('.strategy-map')?.dataset.state==='ready'";
  const zoneText = () =>
    evaluate("Array.from(document.querySelectorAll('.strategy-map .zone-list'),e=>e.innerText).join('|')");
  const pressZone = (attr, value) =>
    evaluate(`document.querySelector('.strategy-map [data-${attr}="${value}"]').click()`);
  const openHole = async (hole) => {
    await evaluate(`document.querySelectorAll('.hole-rail li button')[${hole - 1}].click()`);
    await until(`document.querySelector('.strategy-map')?.dataset.hole==='${hole}' && ${zonesReady}`);
  };
  const setWind = (value) =>
    evaluate(
      `(()=>{const field=document.querySelector('.strategy-map input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,'${value}');field.dispatchEvent(new Event('input',{bubbles:true}))})()`,
    );
  async function selectZone(group, from) {
    // Use the first shot stage that has this kind of zone.
    for (const stage of ["tee", "layup", "approach", "greenside"]) {
      if (await evaluate(`document.querySelector('.strategy-map [data-stage=${stage}]').disabled`)) continue;
      await pressZone("stage", stage);
      await wait(200);
      const id = await evaluate(`document.querySelector('[data-list=${group}] [data-zone]')?.dataset.zone`);
      if (!id) continue;
      const row = `.zone-list [data-zone="${id}"]`;
      const marker = `.zone-marker[data-zone="${id}"]`;
      await until(`document.querySelector('${marker}')`);
      await evaluate(`document.querySelector('${from === "map" ? marker : row}').click()`);
      await until(
        `['${row}','${marker}'].every(s=>document.querySelector(s).getAttribute('aria-pressed')==='true') && document.querySelector('.zone-detail li')`,
      );
      assert.match(await evaluate(`document.querySelector('${row}').innerText`), /\d+ yd to the pin/);
      return;
    }
    assert.fail("No " + group + " zone on any stage");
  }
  await evaluate("clickText('Course strategy')");
  await until("document.querySelector('.strategy-map') && !document.querySelector('.verdict')");
  for (const [name, width, height] of [
    ["Desktop", 1440, 960],
    ["Narrow", 390, 844],
  ]) {
    await resize(width, height);
    for (const [hole, par] of [
      [4, 3],
      [1, 4],
      [3, 5],
    ]) {
      await openHole(hole);
      assert.ok(await evaluate(`document.querySelector('.strategy-map .kicker').innerText.toLowerCase().includes('par ${par}')`));
      assert.ok(await evaluate("document.querySelector('.strategy-map').innerText.includes('unverified mapping')"));
      if (par === 3) assert.ok(await evaluate("document.querySelector('[data-stage=layup]').disabled"));
      await selectZone("best", "list");
      await snap("zonesBestPar" + par + name);
      await selectZone("avoid", "map");
      await snap("zonesAvoidPar" + par + name);
    }
    await openHole(1);
    const profiles = [];
    for (const golfer of ["250", "275", "300"]) {
      await pressZone("golfer", golfer);
      await until("!document.querySelector('.zone-marker')");
      await until(zonesReady);
      profiles.push(await zoneText());
    }
    assert.notEqual(profiles[0], profiles[2]);
    await pressZone("golfer", "own");
    await until(zonesReady + " && document.querySelector('.zone-marker')");
    const flat = await zoneText();
    await evaluate("clickText('1×')");
    await wait(300);
    assert.equal(await zoneText(), flat);
    await evaluate("clickText('3D view')");
    await snap("zonesRaised" + name);
    await evaluate("clickText('Top down');clickText('2×')");
    await setWind(6);
    await until("!document.querySelector('.zone-marker') && !document.querySelector('.zone-list')");
    await until(zonesReady);
    await setWind(0);
    await until("!document.querySelector('.zone-list')");
    await until(zonesReady);
    assert.equal(await zoneText(), flat);
    for (const [flag, message, golfer] of [
      ["failOnce", "Test rejection", "250"],
      ["dropOnce", "Shot simulation is offline", "own"],
    ]) {
      await evaluate(`window.${flag}='/api/strategy-zones'`);
      await pressZone("golfer", golfer);
      await until(
        `document.querySelector('.strategy-map').dataset.state==='error' && document.querySelector('.strategy-map').innerText.includes('${message}')`,
      );
      assert.equal(await evaluate("document.querySelectorAll('.zone-marker').length"), 0);
      await evaluate("clickText('Try again')");
      await until(zonesReady);
    }
  }
  await resize(1440, 960);
  await openHole(10);
  await evaluate("clickText('Auto plan')");
  await until("button('Simulate hole') && !document.querySelector('.zone-marker') && !document.querySelector('.zone-key')");
  await evaluate("mode('caddie')");
  await until("button('Start from tee')");
  await evaluate("clickText('Start from tee')");
  await until("button('Recommend')&&!button('Recommend').disabled");
  await evaluate("clickText('Recommend')");
  await until("!button('Take the highlighted rest').disabled");
  await evaluate("clickText('Take the highlighted rest')");
  await until("document.querySelector('.caddie-steps button') && button('Recommend')");
  await evaluate("document.querySelector('.caddie-steps button').click()");
  await until("button('Take the highlighted rest').disabled && document.querySelector('.results-drawer')");
  await snap("history");
  await call("Page.navigate", { url: url + "?course=mayfield" });
  await until(
    "window.perf?.first && document.querySelector('.server-note')?.innerText.includes('mismatch') && button('Search region').disabled",
  );
  await evaluate("clickText('Retry')");
  await until("document.querySelector('.server-note')?.innerText.includes('mismatch')");
  console.log("Mayfield", await evaluate("measure()"));
  await evaluate("clickText('Relief')");
  await until("performance.getEntriesByType('resource').some(r=>r.name.endsWith('hillshade.png'))");
  console.log("Mayfield relief", await evaluate("measure().resources.slice(-1)"));
  await evaluate("mode('plan')");
  await until("document.querySelector('.mode-column').innerText.includes('connect its shot server')");
  assert.deepEqual(errors, []);
  console.log("Viewer checks passed.");
} finally {
  chrome?.kill();
  server.kill();
}
