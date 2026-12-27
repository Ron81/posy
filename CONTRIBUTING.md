# Contributing

Thanks for poking at Posy. Short version:

We appreciate anybody who is willing to help us with improvements, checks, implementations, whatever you offer - just reach out to us. 
Implementations in other languages are welcome! Please open a PR adding a link to the README. Informal is fine, we're doing this as a hobby.

Some defenitions, just the usual, but to spell them out:

- **Issues are for the protocol** (spec bugs, ambiguities, conformance problems). 
- **Discussions are for everything else** — "how do I do rooms in mediasoup?" belongs there.
- **Spec changes need an issue first.** Say what's wrong or unclear, so we can agree on the fix before anyone writes anything big.
- **The packet format and signaling are frozen since 1.5.0.** A 1.x release only adds: a message, a field, a data type, an error code, a block behind a reserved flag bit (spec §9). Changing or removing what exists (byte layout, bit meanings, the bone/blendshape tables, the §2 messages) needs a major version (`posy/2`). An addition still needs a stated justification: what it solves, what it costs, what was rejected. [`docs/PRIORITIES.md`](docs/PRIORITIES.md) says how it is weighed.
- **One normative source:** if the spec, the reference code and the test vectors disagree, the spec wins and the others get fixed. (The one exception is a spec that is plainly wrong — say so in the issue.)
- **Behaviour changes touch all three together:** spec text, reference implementation and test vectors, in the same PR, with `npm test` green in `reference/js` and `python -m unittest` in `reference/python`.
- **Generated files stay generated:** don't hand-edit `spec/tables.json`, `spec/blendshape-order.json`, `spec/bone-index-table.md` or `reference/js/src/tables.generated.ts` — change `scripts/generate-spec-tables.mjs` and re-run it.
