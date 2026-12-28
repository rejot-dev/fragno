The adoption of AI has seen tremendous growth. It has become normal to hear people talk about what
they have built with AI, how it helps them with everyday tasks, and even how they discuss personal
matters with it. Using it at work as well is a no-brainer: who doesn't want to be more productive at
their job?

At the same time, many concerns linger. Where does company data end up? Who pays for it? Who knows
what AI can reach? In practice, none of them is a reason for people themselves to keep AI out: they
want these tools for their work. The question for an organization is no longer _whether_ to adopt
AI, but _how_, and above all, _who should provide it_.

## The AI push is real

Generative AI has spread faster than any technology before it, at work or at home. By November 2026,
61.0% of American adults aged 18 to 64 used it, four years after ChatGPT's launch. The internet took
about eight years to reach that share, and the personal computer nearly twenty ([GenAI Adoption
Tracker][tracker]).

```figure
ai-adoption-curves
```

Most people pick it up outside work first. Since August 2024, use outside work has risen from 36.0%
to 54.7% of adults. Use at work climbed to 45.2% of workers in May 2026 and has since slipped back
to 38.2%.

And at work, much of it did not start with the employer.

> Microsoft and LinkedIn found that 75% of knowledge workers use AI at work, and that 78% of those
> users bring their own AI tools to work ([Work Trend Index][worktrend]).

People learn these tools in their personal lives and carry them into their jobs.

We predict that the adoption of AI at work is still ramping up. Use at work has dipped recently, but
use outside work keeps rising, and what people learn at home they bring to their jobs. Eventually,
this will be something every company wants to use in one way or another.

## Bring your own AI means bring your own providers

When everyone brings their own subscription, the organization adopts AI anyway, only implicitly. One
colleague uses ChatGPT, another Claude, a third Gemini, a fourth whatever their phone came with.
Each of them is now a channel through which company data leaves the building, to a provider the
organization has no agreement with.

```figure
ai-assistants
```

This is already measurable. Cyberhaven, which monitors data movement in companies, found that 32.3%
of ChatGPT use and 24.9% of Gemini use at work goes through personal accounts
([Cyberhaven][cyberhaven-report]), and that 39.7% of all AI interactions involve sensitive data
([Cyberhaven][cyberhaven-sensitive]).

Sensitive data includes personal data: the customer's email you pasted in to draft a reply, the
patient letter you asked to summarize, the CV you asked for a second opinion on. Under a personal
plan, the terms that govern that data are the ones the employee clicked through, not the ones your
organization would sign. Those terms can change, too: in 2025 Anthropic began training on chats from
its consumer plans unless the user opts out, and keeps the data of those who allow it for up to five
years ([Anthropic][anthropic-terms]). Your organization is the one responsible for its customers'
personal data, and it cannot even list where that data went.

## As usage grows, an obvious question follows

The more useful AI becomes, the more people use it, and the sooner they hit their subscription's
limits. At first they upgrade their own plan. Then they ask the obvious question: _shouldn't work be
paying for this?_

That request reaches a manager, ends up with IT, and then needs an answer from leadership. In
November 2026, 57.8% of the U.S. businesses on Ramp's spending platform paid for AI tools, up 13.5
percentage points in a year ([Ramp AI Index][ramp]). Many pay for more than one provider: 45.6% pay
Anthropic and 40.6% pay OpenAI, so at least 28% pay both. Ramp counts only what businesses pay
through Ramp, so the real share, free tools and personal accounts included, is higher.

```figure
business-ai-adoption
```

We think the conclusion is unavoidable: every organization will provide AI to its people. The ones
that decide deliberately keep control of their data. The ones that don't will find they have adopted
five providers without choosing any of them.

## So who should provide your organization's AI?

The obvious candidates are OpenAI and Anthropic. Their models are excellent, and many people already
use them, so a ChatGPT or Claude business plan feels like the natural next step. Business plans fix
part of the problem above: one provider, an agreement, no training on your data.

But an organization likely wants more than just a model. A model is designed to give a probable
answer, not a guaranteed one: ask it the same thing twice and you can get two different results. For
one person drafting an email, that is fine. An organization needs its processes to end the same way
every time, whoever starts them and however often they run.

That is an engineering problem at the level of the organization: how work is defined, which systems
it touches, who is allowed to do what, and how you check afterwards what happened. A better model
does not solve it, and neither does a seat for every employee. OpenAI and Anthropic also focus
mostly on individual use, so a chat assistant for every employee leaves three problems unsolved.

```figure
three-problems
```

### 1. No incentive to optimize

The model providers sell model usage. Whatever the plan is called, more use means a bigger plan,
more seats or more credits. That is a fair business, but it means your provider has no reason to
help you use fewer tokens.

And most work in an organization repeats. The invoice that arrives every month, the onboarding of
every new customer, the weekly report. An assistant works each of them out again from scratch, every
time, and you pay every time. It also does them a little differently every time, which is not what
you want from the processes your business runs on.

### 2. Sharing is an afterthought

Work in an organization is shared work. The moment someone builds something useful, such as a
prompt, a project or a custom assistant, others want it too. That raises questions a personal
assistant was never designed to answer:

- Who may see it, use it, or change it?
- Where does it live, and what happens to it when its author leaves?
- How does anyone find out it exists?

Without answers, people rebuild what a colleague already built, in their own account, slightly
differently. The organization pays for the same work many times and owns none of it.

### 3. Nobody can see what is connected

Assistants become far more useful when they can reach your tools: email, calendar, CRM, bookkeeping,
shared drives. So people connect them, each to their own assistant, with their own accounts. Every
connection is a door into a company system, opened by one person and invisible to everyone else.
Nobody can answer the questions that matter: which systems can AI reach, on whose behalf, and what
did it do there?

## What organizations need instead

We believe every employee should be given an assistant, but that the organization should govern
those assistants: what people build is shared, the connections to its systems are known, and the
work is done the same way every time. That is why we are building Leyway.

- **Work is written down once.** In Leyway you describe how your business runs, in your own words,
  and agents write it down as workflows. A workflow is a plain program: its steps are fixed, so it
  takes the same path every time and you can read what it will do before it runs. A model is asked
  only the questions code cannot answer, such as how urgent a message is. So the work is not worked
  out again, and paid for again, on every run, and it does not wait for someone to open a chat: a
  workflow starts on its own, on a schedule or when an email or an event from another system
  arrives.
- **What people build belongs to the organization.** Skills teach agents how your business works.
  They live in your organization's workspace, every team can use them, and nothing is lost when
  someone moves on.
- **Every connection has a clear place.** A company account, such as the company's Slack or Stripe,
  is connected to the organization once, and all its workflows share it. A person's own account,
  such as their inbox, stays in their personal workspace, where the organization's owners and admins
  can still see and manage it. So you know which systems AI can reach, and on whose behalf.
- **Agents ask before they act, and record every step.** You see what ran, what it read and what it
  changed.
- **You are not tied to one model provider.** Choose the model for each agent, such as Claude or
  GPT, and switch when a better one ships. Your workflows stay as they are. People can keep the
  assistant they like, too: they can reach the workspace from their own AI, such as Claude, over
  MCP.
- **You choose where your data lives.** Workspaces are stored in the EU or the US.

People have already decided they want AI at work. What is left to decide is whether your
organization chooses how it arrives. If you would like to talk about what that looks like for your
organization, book a call with us; the button is in the corner of this page.

```figure
options-compared
```

## Sources

- Alexander Bick, Adam Blandin and David Deming, [GenAI Adoption Tracker][tracker], survey waves
  from August 2024 to November 2026.
- Microsoft and LinkedIn, [2024 Work Trend Index][worktrend], May 2024.
- Cyberhaven Labs, [2026 AI Adoption & Risk Report][cyberhaven-report], January 2026.
- Cyberhaven, [The AI-driven insider][cyberhaven-sensitive], December 2026.
- Anthropic, [Updates to our consumer terms][anthropic-terms], August 2025.
- Ramp, [Ramp AI Index][ramp], data through November 2026, also published on [FRED][fred].

[tracker]: https://www.genaiadoptiontracker.com/
[worktrend]:
  https://blogs.microsoft.com/blog/2024/05/08/microsoft-and-linkedin-release-the-2024-work-trend-index-on-the-state-of-ai-at-work/
[cyberhaven-report]:
  https://www.cyberhaven.com/press-releases/cyberhaven-2026-ai-adoption-risk-report
[cyberhaven-sensitive]: https://www.cyberhaven.com/blog/ai-driven-insider
[anthropic-terms]: https://www.anthropic.com/news/updates-to-our-consumer-terms
[ramp]: https://ramp.com/data/ai-index
[fred]: https://fred.stlouisfed.org/series/RAMPAIALL
