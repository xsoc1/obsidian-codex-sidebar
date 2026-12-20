// Run after material-browser.mjs. Use its generated, trusted fixture folder.
// These are real browser touch events, not an iPad or a live vendor request.
const {webkit,chromium}=require("playwright");
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path");
const Directory=process.argv[2],Name=process.argv[3]||"webkit";
const files={"fixture.html":"text/html; charset=utf-8","view.js":"text/javascript"};
async function run(){
	const engine=Name==="webkit"?webkit:chromium;
	const browser=await engine.launch({headless:true,...(engine===chromium?{executablePath:process.env.CODEX_LAYOUT_BROWSER}:{})});
	try{
		for(const [width,height,theme] of [[834,1194,"dark"],[1194,834,"light"],[320,670,"light"]]){
			const context=await browser.newContext({hasTouch:true,isMobile:true,deviceScaleFactor:2,viewport:{width,height}});
			const page=await context.newPage(),errors=[];
			page.on("pageerror",err=>errors.push(err.message));
			await page.route("**/*",route=>{
				const url=new URL(route.request().url()),file=url.pathname.slice(1);
				if(url.origin!=="http://localhost"||!Object.hasOwn(files,file))return route.abort();
				let body=fs.readFileSync(path.join(Directory,file),"utf8");
				if(file==="fixture.html"){body=body.replace("<style>",'<meta name="viewport" content="width=device-width, initial-scale=1"><style>');}
				return route.fulfill({contentType:files[file],body});
			});
			await page.goto("http://localhost/fixture.html");
			page.setDefaultTimeout(6000);
			const shot=label=>page.screenshot({path:path.join(Directory,[Name,width,label].join("-")+".png")});
			const tap=label=>page.getByRole("button",{name:label,exact:true}).first().tap();
			try{
				const init=await page.evaluate(async({theme,width,height})=>{
					document.body.className="theme-"+theme+" is-mobile is-tablet";
					await window.reading_case(Math.min(width,416));
					document.querySelector(".codex-navigation").open=false;
					const {Root,Report:V}=window.reading_test;
					Root.style.height=height+"px";
					const start=await window.openNetworkFixture();
					return {bodyWidth:innerWidth,ime:V.IME,...start};
				},{theme,width,height});
				assert.equal(init.bodyWidth,width);assert.ok(init.indexOnly&&init.suggestion&&init.listFits&&init.ime,JSON.stringify(init));
				const input=page.locator(".codex-shelf input[type=search]").last();
				await input.fill("使偏差平方最小的参数");
				await tap("对照");
				await page.locator(".codex-shelf-pair + .codex-shelf-tools select").selectOption("notation");
				await page.waitForSelector(".codex-shelf .mod-cta:not(:disabled)");
				const inspect=()=>page.evaluate(()=>window.networkFixture.inspect());
				assert.deepEqual(await inspect(),{reads:2,edges:0,fits:true});
				await shot("pair");
				await page.locator(".codex-shelf-side button").first().tap();
				await page.waitForSelector("canvas.codex-link-preview-pdf[aria-label]");
				const pageSelect=page.locator(".codex-preview-range select");
				assert.equal(await pageSelect.locator("option").count(),2);
				await pageSelect.selectOption({index:1});
				await page.waitForFunction(()=>document.querySelector("canvas.codex-link-preview-pdf").getAttribute("aria-label").includes("4"));
				await page.locator(".codex-link-preview-footer button").first().tap();
				await page.waitForSelector(".codex-link-preview-footer",{state:"detached"});
				assert.equal(await page.locator(".codex-shelf-pair + .codex-shelf-tools select").inputValue(),"notation");
				if(width>400){
					await page.setViewportSize({width:height,height:width});
					assert.equal((await inspect()).fits,true);
					await page.locator(".codex-shelf-side button").last().tap();
					await page.waitForSelector("canvas.codex-link-preview-pdf[aria-label]");
					await page.locator(".codex-link-preview-footer button").first().tap();
					await page.waitForSelector(".codex-link-preview-footer",{state:"detached"});
					await page.setViewportSize({width,height});
				}
				await tap("确认关联");
				await page.waitForSelector(".codex-shelf .is-linked");
				await page.evaluate(()=>window.networkFixture.reopen());
				await tap("以此为中心");
				assert.match(await page.locator(".codex-shelf .is-linked").innerText(),/a₀ ↔ T\(f\)/);
				await shot("peer");
				await page.locator(".codex-shelf .is-linked button").first().tap();
				await tap("撤销关联");
				await page.waitForSelector(".codex-shelf-results");
				assert.equal((await inspect()).edges,0);
				const trail=await page.evaluate(()=>window.networkFixture.chain());
				assert.ok(Object.values(trail).every(Boolean),JSON.stringify(trail));
				await shot("path");
				await tap("返回列表");
				await page.locator(".codex-shelf-routes > summary").tap();
				await page.locator(".codex-shelf-routes button").first().tap();
				await page.waitForSelector(".codex-path-list");
				assert.equal(await page.locator(".codex-path-list li").count(),3);
				await page.locator(".codex-comparison > summary").tap();
				await page.locator(".codex-comparison > summary").tap();
				const audit=await page.evaluate(async()=>{window.networkFixture.close();return window.reading_test.audit();});
				assert.ok(Object.values(audit).every(Boolean),JSON.stringify(audit));
				await page.locator(".codex-audit summary").tap();
				assert.equal(await page.locator(".codex-audit").getAttribute("open"),null);
				await page.locator(".codex-audit summary").tap();
				await shot("audit");
				await tap("改值核对");
				const result=page.locator(".codex-check-output");
				assert.equal(await result.getAttribute("data-verdict"),"conflict");
				const fact=page.locator(".codex-check-fields textarea").last();
				await fact.fill("k=1/2");await tap("本地核验");
				assert.equal(await result.getAttribute("data-verdict"),"consistent");
				await page.locator(".codex-check-samples > summary").tap();await tap("临界值");
				assert.match(await result.innerText(),/1 < 1 不成立/);
				await page.setViewportSize({width:height,height:width});
				assert.equal(await fact.inputValue(),"k = |1 − 30/15|");
				await shot("verifier");
				await page.setViewportSize({width,height});
				await page.evaluate(()=>window.reading_test.closeCheck());
				await tap("追问这一步");
				assert.match(await page.locator(".codex-send-tools textarea").inputValue(),/0≤k<1/);
				const receipt=await page.evaluate(()=>window.reading_test.proof());
				assert.ok(Object.values(receipt).every(Boolean),JSON.stringify(receipt));
				const proof=page.locator(".codex-proof-input textarea");
				const state=page.locator(".codex-proof-summary");
				await page.setViewportSize({width:height,height:width});
				assert.equal(await state.getAttribute("data-verdict"),"gap");
				assert.match(await state.innerText(),/x=0/);
				await page.setViewportSize({width,height});
				await tap("定位第 2 行");
				assert.equal(await proof.evaluate(E=>E.value.slice(E.selectionStart,E.selectionEnd)),"情形 x>0");
				await proof.fill((await proof.inputValue()).replace("x>0","x≥0"));
				assert.equal(await state.getAttribute("data-verdict"),null);
				await tap("逐步核验");
				assert.equal(await state.getAttribute("data-verdict"),"verified");
				await page.locator(".codex-proof-trace summary").tap();
				await shot("proof");
				await page.evaluate(()=>window.reading_test.closeCheck());
				assert.deepEqual(errors,[]);
				console.log(Name,browser.version(),width,height,theme,"ok");
			} catch(e){await shot("failure");console.error(errors);throw e;}
			finally{await context.close();}
		}
	}finally{await browser.close();}
}
run().catch(E=>{console.error(E);process.exitCode=1;});
