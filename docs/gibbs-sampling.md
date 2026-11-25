# Gibbs Sampling for Bayesian Models

Gibbs sampling is useful when a joint posterior is hard to sample directly and each parameter or block has a full conditional distribution we can draw from. A full conditional is the distribution of one block given the observed data and the current values of every other block. This note accompanies [Bayesian Inference and MCMC](bayesian-mcmc.md) and the [JAGS tutorial](jags_tutor.pdf). The main reference is B. Walsh’s 2004 [Markov Chain Monte Carlo and Gibbs Sampling lecture notes](https://membres.timc.fr/Olivier.Francois/mcmc_gibbs_sampling.pdf).

## One Gibbs sweep

For a model with two unknowns, start from a valid state `(a, b)`. Draw a new `a` conditional on the current `b`. Then draw a new `b` conditional on the **new** `a`. Save the resulting pair after the sweep. In a sequential sweep with more blocks, each update uses the latest available values. To derive a full conditional from the joint posterior, keep the factors that depend on the block being updated and treat the rest as constants. [Walsh, Gibbs sampler](https://membres.timc.fr/Olivier.Francois/mcmc_gibbs_sampling.pdf#page=16)

Each exact conditional update preserves the joint target distribution. This explains why the posterior is invariant under a complete sweep. The chain must also be able to explore the relevant support. Even when the full conditionals are easy to sample, strong dependence can make successive draws similar and convergence slow. Consider jointly updating strongly dependent parameters when their joint conditional is tractable.

## A test problem with a known answer

Use a bivariate normal target with zero means, unit variances and correlation `ρ`, where `|ρ| < 1`. Its two full conditionals are normal.

```text
x_new ~ Normal(mean = ρ × y_old, variance = 1 − ρ²)
y_new ~ Normal(mean = ρ × x_new, variance = 1 − ρ²)
```

Across well-mixed draws, check that both marginal means are near zero, both variances are near one, and the joint sample correlation is near `ρ`. Compare `ρ = 0` with `ρ = 0.95` to see how dependence affects mixing. Check the joint correlation as well as the marginals. Parallel updates using two stale values can produce plausible marginal summaries while sampling the wrong joint distribution. Functions that take a standard deviation require `sqrt(1 − ρ²)` as their scale argument.

## When we might use it

A possible application is a future audit with independently sampled, human-labeled detector outcomes across categories or drafts. A model could estimate rates by group and share information across groups through a common distribution. Gibbs is an option if the resulting full conditionals are tractable. For a single rate with a Beta prior and binomial observations, use the closed-form posterior in the [companion note](bayesian-mcmc.md).

Before relying on an estimate, validate the sampler against a model with a known answer. For the actual fit, inspect multiple chains, effective sample size and Monte Carlo standard error for the quantities driving the decision. Also check the model against the data. A chain that mixes well can still fit an unsuitable model. [Stan posterior analysis](https://mc-stan.org/docs/reference-manual/analysis.html)
