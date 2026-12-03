// Barcha summalar so'mda, stavka yillik foizda.

export function annuityLoan(amount, yearRate, months) {
  const r = yearRate / 1200;
  const monthly = r === 0 ? amount / months : (amount * r) / (1 - (1 + r) ** -months);
  return { first: monthly, last: monthly, total: monthly * months, interest: monthly * months - amount };
}

export function decliningLoan(amount, yearRate, months) {
  const r = yearRate / 1200;
  const principal = amount / months;
  const interest = (amount * r * (months + 1)) / 2;
  return {
    first: principal + amount * r,
    last: principal + principal * r,
    total: amount + interest,
    interest,
  };
}

export function deposit(amount, yearRate, months, capitalize) {
  const r = yearRate / 1200;
  const total = capitalize ? amount * (1 + r) ** months : amount * (1 + r * months);
  return { total, interest: total - amount };
}
