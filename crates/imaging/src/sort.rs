//! Sorting. The standard library makes its own copy of it for every kind of list and every way to compare; there were enough of them to fill
//! a sixth of the module. Here everything is sorted by numbers, with the same code.

/// The smallest first.
pub fn numbers(v: &mut [f64]) {
    v.sort_unstable_by(f64::total_cmp);
}
pub fn floats(v: &mut [f32]) {
    v.sort_unstable_by(f32::total_cmp);
}
pub fn integers(v: &mut [u32]) {
    v.sort_unstable();
}

/// Numbers, each with its place in a list: the smallest first, and of equal ones the one that came first.
#[inline(never)]
pub fn ranked(v: &mut [(f64, u32)]) {
    v.sort_unstable_by(|a, b| a.0.total_cmp(&b.0).then(a.1.cmp(&b.1)));
}

/// Sorts a list by a number that each thing in it has, the smallest first. Equal ones stay in their order, as they do in JavaScript.
pub fn by<T>(list: &mut [T], number: impl Fn(&T) -> f64) {
    // (+ 0: there is a negative zero, and it equals the other)
    let mut order: Vec<(f64, u32)> = list.iter().zip(0..).map(|(v, i)| (number(v) + 0.0, i)).collect();
    ranked(&mut order);
    for i in 0..list.len() {
        // what lay there has made way for others since
        let mut from = order[i].1 as usize;
        while from < i {
            from = order[from].1 as usize;
        }
        list.swap(i, from);
        order[i].1 = from as u32;
    }
}

/// The largest first.
pub fn down_by<T>(list: &mut [T], number: impl Fn(&T) -> f64) {
    by(list, |v| -number(v));
}

/// `by` for a handful of things.
pub fn few_by<T>(list: &mut [T], number: impl Fn(&T) -> f64) {
    for i in 1..list.len() {
        let mut k = i;
        while k > 0 && number(&list[k]) < number(&list[k - 1]) {
            list.swap(k, k - 1);
            k -= 1;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{by, down_by, few_by};

    #[test]
    fn equal_ones_stay_in_order() {
        let mut state = 1u32;
        let mut next = || {
            state = state.wrapping_mul(1103515245).wrapping_add(12345);
            state >> 16
        };
        for n in [0, 1, 2, 3, 4, 9, 40, 500] {
            let list: Vec<(f64, usize)> = (0..n).map(|i| (f64::from(next() % 7) - 3.0, i)).collect();
            let (mut up, mut down, mut few) = (list.clone(), list.clone(), list.clone());
            by(&mut up, |v| v.0);
            down_by(&mut down, |v| v.0);
            few_by(&mut few, |v| v.0);
            let (mut want, mut turned) = (list.clone(), list);
            want.sort_by(|a, b| a.0.total_cmp(&b.0));
            turned.sort_by(|a, b| b.0.total_cmp(&a.0));
            assert_eq!((&up, &few, down), (&want, &want, turned));
        }
        let mut zeros = [0.0, -0.0, 0.0];
        by(&mut zeros, |v| *v);
        assert!(zeros[1].is_sign_negative());
    }
}
