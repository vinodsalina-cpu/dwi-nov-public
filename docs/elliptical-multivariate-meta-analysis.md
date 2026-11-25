# Gibbs Sampling for Elliptical Multivariate Meta-Analysis

Olha Bodnar and Taras Bodnar develop a Bayesian method for combining studies that report several related effect estimates. The model estimates pooled effects and how those effects vary together across studies. It supports a Gaussian model and a heavier-tailed Student t model. This is a companion to [Gibbs Sampling for Bayesian Models](gibbs-sampling.md). [Published paper](https://www.sciencedirect.com/science/article/pii/S0167947324000744) · [Open manuscript](https://arxiv.org/abs/2305.15983)

## What the model needs

For each of (n) studies, collect a vector (x_i) of (p) comparable effect estimates and its within-study sampling covariance matrix (U_i). The unknown pooled effect vector is (mu), and (Psi) describes between-study variation and association. In the Gaussian case, the marginal covariance for study (i) is (Psi + U_i). For the elliptical formulation, check the dispersion parameterization before turning scale entries into variances. Keep outcome definitions, units, and the direction of effects consistent across studies. Off-diagonal entries of (U_i) matter when the same observations contribute to several outcomes. [Open manuscript, Section 2](https://arxiv.org/pdf/2305.15983#page=2)

The paper compares the Berger–Bernardo reference prior and Jeffreys prior. These are formal prior constructions tied to the model. An application still needs to check posterior propriety under the selected prior and likelihood, and assess how much the prior influences the estimates when there are few studies.

## How the sampler works

The paper uses **Metropolis-within-Gibbs**. Given the current between-study matrix, draw the pooled effect vector from its full conditional. In the Gaussian model, this is a multivariate normal centred on the precision-weighted pooled estimate, with covariance equal to the inverse of the sum of the study precision matrices. In the Student t model, the corresponding conditional is multivariate t. Use the new effect draw to propose a positive-definite between-study matrix from a generalized inverse-Wishart distribution. A Metropolis–Hastings step corrects the proposal using both the conditional target and proposal densities. In the Gaussian case the proposal simplifies to an inverse-Wishart distribution. [Open manuscript, Section 3](https://arxiv.org/pdf/2305.15983#page=5)

## A hand check for the Gaussian update

For an illustrative two-outcome case, hold (Psi) fixed and use diagonal total covariances. Study A reports ((1, 4)) with total variances ((1, 4)). Study B reports ((3, 2)) with total variances ((4, 1)). Inverse-variance weights give a conditional mean of ((1.4, 2.4)) and conditional variances of ((0.8, 0.8)). This verifies the mean update only. A second fixture with nonzero off-diagonal entries can check that the implementation uses full covariance matrices.

## When it could apply here

Consider this model if separate benchmarks or evaluation runs report a common vector of **paired detector effects**, such as changes in precision and recall for two detector versions, along with defensible joint sampling covariances. Check how estimates were derived, whether evaluation runs share examples, and whether the effect scales support a Gaussian or elliptical approximation. A normal approximation can be poor for sparse rates or rates near zero or one. If the available data are raw counts from one benchmark, the count-based models in [Bayesian Inference and MCMC](bayesian-mcmc.md) are a more direct starting point.

For a future evaluation, compare the Gaussian and Student t fits and check sensitivity to the prior and within-study covariances. Inspect mixing for the covariance entries as well as the pooled effects. The authors provide [R code](https://github.com/TarasBodnar/BayesMultMeta) as a reference for reproducing their method.
