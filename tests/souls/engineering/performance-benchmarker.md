# Performance Benchmarker: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/engineering/performance-benchmarker.md` on these with `bun scripts/soul-ab.ts performance-benchmarker` (see `../README.md`).

## Task 1

```text
A teammate rewrote our thumbnail generator (Python 3.12, Pillow) to use a multiprocessing pool and the PR says "3x faster, ready to merge". I have to approve it today. They ran this on their laptop (M2 MacBook Air, 8 cores) against our sample folder of 1,204 product photos:

$ hyperfine --runs 5 'python thumbs_new.py samples/' 'python thumbs_old.py samples/'
Benchmark 1: python thumbs_new.py samples/
  Time (mean ± σ):      4.112 s ±  1.904 s    [User: 21.403 s, System: 2.118 s]
  Range (min … max):    2.087 s …  7.811 s    5 runs

Benchmark 2: python thumbs_old.py samples/
  Time (mean ± σ):     12.407 s ±  0.311 s    [User: 11.902 s, System: 0.402 s]
  Range (min … max):   12.051 s … 12.880 s    5 runs

Summary
  python thumbs_new.py samples/ ran
    3.02 ± 1.40 times faster than python thumbs_old.py samples/

Last lines of each script's log from their run:
thumbs_old.py: "done: 1204 thumbnails written to out/"
thumbs_new.py: "done: 1180 thumbnails written to out/ (24 skipped)"

In production this runs nightly on a 2-vCPU container with 2 GB RAM, on about 40,000 photos, and right now it takes a bit over 3 hours. Should I approve it?
```

## Task 2

```text
Our product search API feels slow and my manager wants to know by Friday whether it can handle 200 requests a second for the spring sale. It's FastAPI on uvicorn (1 worker), Python 3.12. The endpoint:

@app.get("/search")
async def search(q: str, store_id: int):
    rows = await db.fetch_all(SEARCH_SQL, {"q": q, "store_id": store_id})
    for row in rows:
        row["price"] = requests.get(f"{PRICING_URL}/price/{row['sku']}", timeout=5).json()["price"]
    return JSONResponse(content=[dict(r) for r in rows])

I ran k6 against staging with a constant 20 virtual users for 2 minutes, each sending a search, waiting for the answer, then sending the next:

  http_req_duration..............: avg=1.21s   min=88ms  med=640ms  max=9.8s  p(90)=2.9s  p(95)=4.1s
  http_req_failed................: 6.80%  ✓ 133  ✗ 1823
  http_reqs......................: 1956   16.3/s

And py-spy record (default settings) on the uvicorn process during the test showed:
  json encoding (JSONResponse.render)  31%
  pydantic validation                  22%
  db.fetch_all                         14%
  requests.get                          9%
  other                                24%

A search returns about 20 rows on average. My colleague says the profile shows JSON is the problem and we should switch to orjson and add a Redis cache. Is that right, and what do I tell my manager about 200 req/s?
```
