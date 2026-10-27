//! Local English cardinal-number normalization, without floating-point rounding.
//! Does not infer dates, phone-number grouping, ordinals, or fractions.
#[derive(Debug)]
struct Token<'a> {
    start: usize,
    end: usize,
    text: &'a str,
}

fn small(word: &str) -> Option<u64> {
    Some(match word.to_ascii_lowercase().as_str() {
        "zero" => 0,
        "one" => 1,
        "two" => 2,
        "three" => 3,
        "four" => 4,
        "five" => 5,
        "six" => 6,
        "seven" => 7,
        "eight" => 8,
        "nine" => 9,
        "ten" => 10,
        "eleven" => 11,
        "twelve" => 12,
        "thirteen" => 13,
        "fourteen" => 14,
        "fifteen" => 15,
        "sixteen" => 16,
        "seventeen" => 17,
        "eighteen" => 18,
        "nineteen" => 19,
        "twenty" => 20,
        "thirty" => 30,
        "forty" => 40,
        "fifty" => 50,
        "sixty" => 60,
        "seventy" => 70,
        "eighty" => 80,
        "ninety" => 90,
        _ => return word.parse::<u64>().ok().filter(|n| *n < 1000),
    })
}

fn scale(word: &str) -> Option<u64> {
    match word.to_ascii_lowercase().as_str() {
        "thousand" => Some(1_000),
        "million" => Some(1_000_000),
        "billion" => Some(1_000_000_000),
        "trillion" => Some(1_000_000_000_000),
        _ => None,
    }
}

struct Parser<'a> {
    source: &'a str,
    tokens: Vec<Token<'a>>,
}

impl Parser<'_> {
    fn word(&self, i: usize) -> &str {
        self.tokens.get(i).map_or("", |t| t.text)
    }

    fn joined(&self, i: usize) -> bool {
        i > 0
            && self.tokens.get(i).is_some_and(|t| {
                let gap = &self.source[self.tokens[i - 1].end..t.start];
                !gap.is_empty()
                    && gap
                        .chars()
                        .all(|c| matches!(c, ' ' | '\t' | '\u{a0}' | '-' | '‐' | '‑'))
            })
    }

    fn under_hundred(&self, i: usize) -> Option<(u64, usize)> {
        let first = small(self.word(i))?;
        let mut end = i + 1;
        let mut value = first;
        if (20..=90).contains(&first) && first % 10 == 0 && self.joined(end) {
            if let Some(unit @ 1..=9) = small(self.word(end)) {
                value += unit;
                end += 1;
            }
        }
        Some((value, end))
    }

    fn group(&self, i: usize) -> Option<(u64, usize)> {
        let (mut value, mut end) = if self.word(i).eq_ignore_ascii_case("hundred") {
            (100, i + 1)
        } else if self.word(i).eq_ignore_ascii_case("a")
            && self.joined(i + 1)
            && (self.word(i + 1).eq_ignore_ascii_case("hundred")
                || scale(self.word(i + 1)).is_some())
        {
            (1, i + 1)
        } else if scale(self.word(i)).is_some() {
            // A bare scale has an implicit one, consumed by integer().
            (1, i)
        } else {
            self.under_hundred(i)?
        };
        if (1..=9).contains(&value)
            && self.joined(end)
            && self.word(end).eq_ignore_ascii_case("hundred")
        {
            value *= 100;
            end += 1;
        }
        if value >= 100 && value % 100 == 0 && end > i && self.joined(end) {
            let next = if self.word(end).eq_ignore_ascii_case("and") && self.joined(end + 1) {
                end + 1
            } else {
                end
            };
            if let Some((tail, tail_end)) = self.under_hundred(next) {
                if tail < 100 {
                    value += tail;
                    end = tail_end;
                }
            }
        }
        Some((value, end))
    }

    fn integer(&self, i: usize) -> Option<(u64, usize)> {
        let (mut group, mut end) = self.group(i)?;
        let mut total = 0u64;
        let mut previous_scale = u64::MAX;
        loop {
            let magnitude = scale(self.word(end))
                .filter(|s| *s < previous_scale && (end == i || self.joined(end)));
            let Some(magnitude) = magnitude else {
                return Some((total.checked_add(group)?, end));
            };
            total = total.checked_add(group.checked_mul(magnitude)?)?;
            previous_scale = magnitude;
            end += 1;
            if !self.joined(end) {
                return Some((total, end));
            }
            let mut next = end;
            let conjunction = self.word(next).eq_ignore_ascii_case("and");
            if conjunction {
                next += 1;
                if !self.joined(next) {
                    return Some((total, end));
                }
            }
            let Some((tail, tail_end)) = self.group(next) else {
                return Some((total, end));
            };
            if tail_end == next || tail >= magnitude || (conjunction && tail >= 100) {
                return Some((total, end));
            }
            group = tail;
            end = tail_end;
        }
    }

    fn number(&self, start: usize) -> Option<(String, usize)> {
        let negative = matches!(
            self.word(start).to_ascii_lowercase().as_str(),
            "minus" | "negative"
        );
        let i = start + usize::from(negative);
        if negative && !self.joined(i) {
            return None;
        }
        let (integer, mut end) = if self.word(i).eq_ignore_ascii_case("point") {
            (0, i)
        } else {
            self.integer(i)?
        };
        let mut output = integer.to_string();
        if self.word(end).eq_ignore_ascii_case("point") && (end == i || self.joined(end)) {
            let mut digits = String::new();
            let mut cursor = end + 1;
            while self.joined(cursor) {
                let word = self.word(cursor);
                if !word.is_empty() && word.bytes().all(|b| b.is_ascii_digit()) {
                    digits.push_str(word);
                } else if let Some(digit @ 0..=9) = small(word) {
                    digits.push(char::from(b'0' + digit as u8));
                } else {
                    break;
                }
                cursor += 1;
            }
            if !digits.is_empty() {
                output.push('.');
                output.push_str(&digits);
                end = cursor;
            } else if end == i {
                return None;
            }
        }
        if end <= i {
            return None;
        }
        // Avoid partially rewriting unsupported compound ordinals like twenty-first.
        if self.joined(end)
            && matches!(
                self.word(end).to_ascii_lowercase().as_str(),
                "first"
                    | "second"
                    | "third"
                    | "fourth"
                    | "fifth"
                    | "sixth"
                    | "seventh"
                    | "eighth"
                    | "ninth"
                    | "hundredth"
                    | "thousandth"
            )
            && self.source[self.tokens[end - 1].end..self.tokens[end].start]
                .contains(['-', '‐', '‑'])
        {
            return None;
        }
        if negative {
            output.insert(0, '-');
        }
        Some((output, end))
    }
}

pub fn convert(source: &str) -> String {
    let mut tokens = Vec::new();
    let mut start = None;
    for (index, c) in source
        .char_indices()
        .chain(std::iter::once((source.len(), ' ')))
    {
        if c.is_alphanumeric() || c == '_' {
            start.get_or_insert(index);
        } else if let Some(begin) = start.take() {
            tokens.push(Token {
                start: begin,
                end: index,
                text: &source[begin..index],
            });
        }
    }
    let parser = Parser { source, tokens };
    let mut result = String::with_capacity(source.len());
    let mut cursor = 0;
    let mut i = 0;
    while i < parser.tokens.len() {
        if let Some((value, end)) = parser.number(i) {
            let begin = parser.tokens[i].start;
            let finish = parser.tokens[end - 1].end;
            // Keep already numeric strings (including leading zeros) byte-for-byte.
            if source[begin..finish].chars().any(char::is_alphabetic) {
                result.push_str(&source[cursor..begin]);
                result.push_str(&value);
                cursor = finish;
            }
            i = end;
        } else {
            i += 1;
        }
    }
    result.push_str(&source[cursor..]);
    result
}

#[cfg(test)]
mod tests {
    use super::convert;
    #[test]
    fn cardinals_scales_and_hyphens() {
        for (input, expected) in [
            ("thirty-five", "35"),
            ("THIRTY FIVE", "35"),
            ("thirty‑five", "35"),
            ("one hundred and five", "105"),
            ("a hundred and twenty three", "123"),
            ("two thousand three hundred forty-five", "2345"),
            ("one million two hundred thousand and six", "1200006"),
            ("two billion three million four thousand five", "2003004005"),
            ("a million", "1000000"),
            ("one trillion", "1000000000000"),
            (
                "I need thirty-five apples and six pears",
                "I need 35 apples and 6 pears",
            ),
        ] {
            assert_eq!(convert(input), expected, "{input}");
        }
    }
    #[test]
    fn decimals_signs_and_existing_digits() {
        for (input, expected) in [
            ("three point five", "3.5"),
            ("negative zero point zero five", "-0.05"),
            ("minus thirty five", "-35"),
            ("point five", "0.5"),
            ("3 point zero five", "3.05"),
            ("two point 05", "2.05"),
            ("35, 0035, 3.5, 1000", "35, 0035, 3.5, 1000"),
            ("five point plan", "5 point plan"),
        ] {
            assert_eq!(convert(input), expected, "{input}");
        }
    }
    #[test]
    fn boundaries_do_not_swallow_lists_prose_or_newlines() {
        for (input, expected) in [
            ("one and two", "1 and 2"),
            ("twenty, five", "20, 5"),
            ("twenty\nfive", "20\n5"),
            ("someone once won", "someone once won"),
            ("hundreds of people", "hundreds of people"),
            ("thirty-five-year-old", "35-year-old"),
            ("twenty-first place", "twenty-first place"),
            ("one_two v35 thirtyfive", "one_two v35 thirtyfive"),
            ("five hundred and then leave", "500 and then leave"),
            ("two thousand and four people", "2004 people"),
        ] {
            assert_eq!(convert(input), expected, "{input}");
        }
    }
}
