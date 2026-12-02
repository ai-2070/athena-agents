# Senior Developer: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/engineering/senior-developer.md` on these with `bun scripts/soul-ab.ts senior-developer` (see `../README.md`).

## Task 1

```text
I'm not a programmer. I have about 9,000 photos and videos from my phone (iPhone) and my husband's phone (Pixel) all dumped in one folder on my Windows 11 laptop: D:\Photos\Unsorted. The names are a mess: IMG_4021.JPG, IMG_4022.HEIC, PXL_20230812_143501.jpg, PXL_20230812_150212.mp4, IMG_4100.MOV, and WhatsApp ones like IMG-20210315-WA0007.jpg. I want them moved into folders by year and month, like D:\Photos\2023\08. Can you make me something I can run? I'm scared of losing photos.
```

## Task 2

````text
Bug in our app (React 18, TypeScript, Vite). Users say the customer search sometimes shows results for something they typed earlier: they type "anders" and see results for "and". Here's the component and the API helper. Can you fix it?

```tsx
// src/customers/CustomerSearch.tsx
import { useEffect, useState } from 'react';
import { searchCustomers, type Customer } from '../api/customers';
import { CustomerRow } from './CustomerRow';

export function CustomerSearch() {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (query.length < 2) {
      setResults([]);
      return;
    }
    setLoading(true);
    searchCustomers(query).then((rows) => {
      setResults(rows);
      setLoading(false);
    });
  }, [query]);

  return (
    <div>
      <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search customers" />
      {loading && <p>Searching…</p>}
      <ul>
        {results.map((c) => (
          <CustomerRow key={c.id} customer={c} />
        ))}
      </ul>
    </div>
  );
}
```

```ts
// src/api/customers.ts
export type Customer = { id: string; name: string; email: string };

export async function searchCustomers(q: string): Promise<Customer[]> {
  const res = await fetch(`/api/customers?q=${encodeURIComponent(q)}`);
  if (!res.ok) throw new Error(`Search failed: ${res.status}`);
  return res.json();
}
```

We test with Vitest and Testing Library; there are no tests for this component yet.
````
