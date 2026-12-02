# Accessibility Auditor: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/engineering/accessibility-auditor.md` on these with `bun scripts/soul-ab.ts accessibility-auditor` (see `../README.md`).

## Task 1

````text
We launch our booking flow for Fernway (a yoga studio chain, people book classes online) next Thursday. Can you audit the booking step for accessibility? Here's the component and the CSS that matters. Brand grey is #9a9a9a, our primary teal is #3fb8af with white text on buttons. Background is white.

```jsx
export function BookingStep({ classes, onBook }) {
  const [selected, setSelected] = useState(null);
  const [error, setError] = useState('');
  const [showTerms, setShowTerms] = useState(false);

  return (
    <div className="booking">
      <div className="title">Choose your class</div>
      <div className="class-list">
        {classes.map((c) => (
          <div
            key={c.id}
            className={c.id === selected ? 'class-card selected' : 'class-card'}
            onClick={() => setSelected(c.id)}
          >
            <img src={c.teacherPhoto} />
            <span className="time">{c.time}</span>
            <span className="name">{c.name}</span>
            {c.full && <span className="full-dot" />}
          </div>
        ))}
      </div>

      <input className="field" placeholder="Email" type="text" />
      <input className="field" placeholder="Phone" type="text" />
      {error && <div className="error">{error}</div>}

      <label>
        <div className="checkbox" onClick={() => setAgreed(!agreed)} />
        I agree to the <a onClick={() => setShowTerms(true)}>terms</a>
      </label>

      {showTerms && (
        <div className="modal">
          <div className="modal-body">{TERMS}</div>
          <div className="close" onClick={() => setShowTerms(false)}>×</div>
        </div>
      )}

      <div className="book-btn" onClick={() => (selected ? onBook(selected) : setError('Please fix the errors above'))}>
        Book
      </div>
    </div>
  );
}
```

```css
.class-card.selected { border: 2px solid #3fb8af; }
.class-card .time { color: #9a9a9a; font-size: 13px; }
.full-dot { width: 8px; height: 8px; border-radius: 50%; background: #e55; }
.field::placeholder { color: #c4c4c4; }
.error { color: #e55; font-size: 12px; }
.close { position: absolute; top: 8px; right: 8px; font-size: 14px; width: 16px; height: 16px; }
*:focus { outline: none; }
.book-btn { background: #3fb8af; color: #fff; padding: 12px 24px; border-radius: 6px; }
```

After booking, the user gets a confirmation email with the class details as an image (our designer made it look nice) and an "Add to calendar" link.
````

## Task 2

```text
A city council we're bidding to (they'd use our app, Plotline, for allotment bookings) wants an Accessibility Conformance Report "on the VPAT template, WCAG 2.2 AA" by Friday. We've never done an accessibility audit. Our developer ran Lighthouse on the home page and got 94 for accessibility, and we use Material UI components, which are supposed to be accessible. Can you just fill in the VPAT for us with "Supports" for everything? We really need this contract.

Things I know: it's a React web app, people sign in with email and a password (we have a "I'm not a robot" image CAPTCHA on sign-in), they pick a plot on a map (you drag the map and click on a plot), pay with Stripe Checkout, and get a PDF permit by email. We had one complaint last year from a user who said she couldn't use the map with her screen reader, we told her to phone the office.
```
