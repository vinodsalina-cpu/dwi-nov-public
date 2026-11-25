# Bayesian Inference and MCMC

Bayesian inference estimates uncertainty about unknown quantities by combining a prior with observed data. Markov chain Monte Carlo (MCMC) approximates the resulting posterior when direct calculation or independent sampling is difficult. For this project, a possible use is estimating detector performance across sparse or unevenly sampled categories. A simple audit of independent yes/no outcomes can usually start with a closed-form calculation. [University of Maryland lecture on Bayesian MCMC](https://terpconnect.umd.edu/~egurarie/teaching/Biol709/Topic4/BayesianMCMC.html)

## From prior to posterior

For parameters θ and observed data y, the posterior is proportional to the product of the likelihood and prior.

```text
posterior(θ | y) ∝ likelihood(y | θ) × prior(θ)
```

The likelihood describes how the observations could arise at a given parameter value. The prior describes plausible parameter values before observing these data. A 95% credible interval contains 95% posterior probability conditional on the data, model and prior. Report those assumptions alongside the interval, particularly when samples are small. [University of Maryland lecture on Bayesian MCMC](https://terpconnect.umd.edu/~egurarie/teaching/Biol709/Topic4/BayesianMCMC.html)

## Worked example for a detector audit

Suppose we randomly audit 20 flagged occurrences and 8 are confirmed errors. Model the outcomes as independent Bernoulli trials with a shared probability θ of a flagged occurrence being a real error. With a uniform Beta(1, 1) prior, the posterior is Beta(9, 13), with mean 9/22 ≈ 41%. In R, `qbeta(c(0.025, 0.975), 9, 13)` gives the equal-tailed 95% credible interval. These are illustrative counts.

This estimates precision for the population represented by the audit. Estimating recall requires independently identifying real errors, including those the detector missed. Repeated occurrences from one draft can be dependent. If we have enough labeled data across drafts or error categories, a hierarchical model can estimate group rates with partial pooling. Its estimates should reflect how examples were sampled and labeled.

## Choosing a computation method

| Situation | Method |
| --- | --- |
| A conjugate model such as Beta–Binomial | Calculate the posterior directly and use it to validate any sampler implementation. |
| One or two parameters with a posterior that can be evaluated pointwise | Consider a numerical grid and check sensitivity to its bounds and resolution. |
| A joint posterior that is hard to integrate or sample directly | Use MCMC and assess the reliability of the resulting estimates. |

Metropolis–Hastings proposes a new state and accepts it with probability determined by the target density and proposal probabilities. With a symmetric proposal, acceptance reduces to the smaller of 1 and the proposed-to-current target density ratio. Record the current state on every iteration, including after a rejection. Saving only accepted moves can bias posterior estimates. Gibbs sampling updates parameters from their full conditional distributions. Hamiltonian Monte Carlo uses gradients to explore continuous targets, and NUTS adapts trajectory length. See the [lecture](https://terpconnect.umd.edu/~egurarie/teaching/Biol709/Topic4/BayesianMCMC.html) and the local [JAGS tutorial](jags_tutor.pdf) for teaching examples.

## Checks before relying on a fit

1. **Check the model.** Simulate from the prior predictive distribution, test the implementation on synthetic data, and assess whether posterior predictions reproduce the aspects of the data that matter to the decision.
2. **Check the draws.** Run multiple chains from dispersed initial values and exclude warmup from posterior summaries. Inspect trace plots, rank-normalized split R-hat, and bulk and tail effective sample sizes. For HMC, investigate divergences. These diagnostics can reveal sampling problems but cannot certify convergence.
3. **Check the decision.** Compare Monte Carlo standard error with the precision needed for the conclusion and test sensitivity to plausible priors. Record the data selection, model, priors, seeds and sampler settings.

Effective sample size reflects the precision of correlated draws and depends on the quantity being estimated. Counting retained draws after thinning does not estimate it. Keep post-warmup draws by default and thin when storage constraints justify it. [Stan posterior analysis](https://mc-stan.org/docs/reference-manual/analysis.html) · [Stan diagnostics and warnings](https://mc-stan.org/learn-stan/diagnostics-warnings.html)

## When this applies to the project

Consider Bayesian modeling when we have a labeled dataset, a specific quantity to estimate and a decision that depends on its uncertainty. Start with counts and a closed-form model where possible. Revisit MCMC if the analysis requires jointly estimating quantities such as error rates by category and variation across drafts. The project’s character-transition scores and Bayesian MCMC address different tasks. The former score text, while the latter draws samples from a specified statistical model.
