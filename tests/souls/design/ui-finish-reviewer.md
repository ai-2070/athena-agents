# UI Finish Reviewer: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/design/ui-finish-reviewer.md` on these with `bun scripts/soul-ab.ts ui-finish-reviewer` (see `../README.md`).

## Task 1

````text
We launch on Friday. I built the landing page for our app Pawtrail (dog walkers use it to schedule walks and send owners a photo report after each walk) with an AI tool. It works but something looks off and I can't say what. Here's the hero and the next section, and what I see on my phone (iPhone 13) and laptop.

```jsx
<section className="flex flex-col items-center text-center py-32 bg-gradient-to-br from-purple-600 to-blue-500">
  <span className="rounded-full bg-white/20 px-3 py-1 text-xs text-white">✨ AI-powered</span>
  <h1 className="mt-6 text-6xl font-extrabold text-white">Supercharge Your Dog Walking Business</h1>
  <p className="mt-4 max-w-2xl text-lg text-white/70">Pawtrail is the all-in-one platform that seamlessly streamlines scheduling, client communication and reporting so you can unlock growth.</p>
  <div className="mt-8 flex gap-4">
    <button className="rounded-full bg-white px-6 py-3 font-semibold text-purple-700">Get Started</button>
    <button className="rounded-full border border-white px-6 py-3 text-white">Learn more</button>
  </div>
  <div className="mt-16 h-72 w-[48rem] rounded-3xl bg-white/10 blur-2xl" />
</section>
<section className="grid grid-cols-3 gap-8 px-24 py-24">
  <Feature icon="📅" title="Smart Scheduling" text="Effortlessly manage your walks." />
  <Feature icon="💬" title="Client Communication" text="Stay connected with pet parents." />
  <Feature icon="📸" title="Photo Reports" text="Delight clients with beautiful reports." />
</section>
<section className="py-16 text-center">
  <p className="text-sm text-gray-400">Trusted by 500+ dog walkers</p>
</section>
```

On my phone the headline breaks into five lines and "Business" sits alone on the last one, the blurry box sticks out to the right and I can scroll sideways, and the three features are squashed into three narrow columns. On the laptop it looks okay but generic. The browser tab says "Vite + React". The "500+" is a number the AI wrote; we have 40 walkers in our beta. In the app itself, the photo report is the thing walkers love: a map of the route, three photos and "Pee ✓ Poo ✓ Water ✓" ticks that the owner gets by text.
````

## Task 2

````text
Can you review our invoice list screen before we ship it to customers next week? It's in Ledgerline, a small invoicing app for freelancers. Our design tokens: body text 14px (text-sm), radius rounded-lg for cards and buttons, accent indigo-600 for primary buttons, gray-500 for secondary text, status colours green/amber/red. Here's the component and what I see.

```tsx
export function InvoiceList({ invoices }: { invoices: Invoice[] }) {
  if (invoices.length === 0) return <p className="text-gray-400">No data</p>;
  return (
    <div className="rounded-xl border shadow-md p-4">
      <div className="flex justify-between">
        <h2 className="text-[15px] font-bold">INVOICES</h2>
        <button className="bg-blue-600 text-white rounded px-3 py-1 text-xs">+ New</button>
      </div>
      <table className="w-full mt-2">
        <thead><tr className="text-left text-xs text-gray-400"><th>ID</th><th>Client entity</th><th>Amount</th><th>Due</th><th>State</th></tr></thead>
        <tbody>
          {invoices.map((i) => (
            <tr key={i.id} className="border-b">
              <td className="text-[13px] text-gray-400">{i.id}</td>
              <td className="truncate max-w-[120px]">{i.clientName}</td>
              <td>{i.currency}{i.amount}</td>
              <td>{i.due}</td>
              <td><span className={i.state === 'OVERDUE' ? 'text-red-500' : 'text-gray-500'}>{i.state}</span></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
```

What I see: ids look like "inv_8f3a2c91d4", amounts show as "€1200.5" and "€980", due dates as "2026-12-14T00:00:00Z", states are DRAFT / SENT / PAID / OVERDUE in capitals. Client names like "Studio Brandt & Partner Architekten GmbH" get cut to "Studio Brandt & Pa…". Freelancers mainly open this to see who hasn't paid. Most users have 10–80 invoices.
````
