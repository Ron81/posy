# What Posy optimises for

How a proposal for Posy is weighed. The spec says what holds today; this page says what decides about
a change.

## Four gates

A proposal has to pass all four.

1. **Compatible.** A peer that implements 1.5.0 copes with it (spec §9, §2.7). Otherwise it is a
   candidate for `posy/2`.
2. **Needed.** There is a real consumer, a measured fault, or a goal of the project with a running
   example.
3. **Humanoid.** It is about the motion of a humanoid body, declared extras included.
4. **Light on the server.** The server forwards frames unchanged and checks header and length only.

## Six priorities, in this order

1. **Safe.** Only authorised senders are heard, they send only what was granted, every input has an
   upper bound, and a machine that gets no data stops.
2. **Fault tolerant.** Every frame reads without earlier ones, a lost one is never sent again, and what
   a peer does not know it ignores.
3. **Clear, for people and AI agents.** One source without contradictions, tables and checks as data,
   and enough in this repository to write an implementation from it alone.
4. **Fast.** Little added delay, no mandatory buffer for machines, cheap to encode and decode.
5. **Light on bandwidth.** What is not declared costs no byte, and where nobody watches nothing is sent.
6. **Versatile.** Receivers with the avatar file, without it and with motors work from the same frames,
   and any source of motion may send.

## When two of them conflict

1. The gates come first, then what the spec states as a MUST, then the order above.
2. Between two priorities the one with the lower number wins.
3. A measurement beats an argument.
4. An option that costs those who do not use it no byte, no code and no work on the server does not
   count against 4 and 5. It does count against 3, because everyone has to read it.

## What a proposal states

Who needs it and for what; which priorities it serves and which it costs; bytes per frame and kbit/s at
30 Hz; what a 1.5.0 peer does with it; what was rejected and why.
