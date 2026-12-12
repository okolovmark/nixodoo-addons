"""Domains as lists in prefix notation, as the AI deny list writes, walks and combines them.

Odoo 19 deprecates odoo.osv.expression, whose helpers the tools combined their domains with, for odoo.fields.Domain,
which rewrites the conditions as it builds them. These keep the helpers' list semantics, as Odoo 18 had them: a domain
stays the list of terms it was written as, its "!" distributed only where asked.
"""

NOT_OPERATOR = "!"
OR_OPERATOR = "|"
AND_OPERATOR = "&"
DOMAIN_OPERATORS = (NOT_OPERATOR, OR_OPERATOR, AND_OPERATOR)
# The term operators a domain the tools take may hold; "<>" is read as "!=".
TERM_OPERATORS = (
    "=",
    "!=",
    "<=",
    "<",
    ">",
    ">=",
    "=?",
    "=like",
    "=ilike",
    "like",
    "not like",
    "ilike",
    "not ilike",
    "in",
    "not in",
    "child_of",
    "parent_of",
    "any",
    "not any",
)
NEGATIVE_TERM_OPERATORS = ("!=", "not like", "not ilike", "not in")
DOMAIN_OPERATORS_NEGATION = {AND_OPERATOR: OR_OPERATOR, OR_OPERATOR: AND_OPERATOR}
TERM_OPERATORS_NEGATION = {
    "<": ">=",
    ">": "<=",
    "<=": ">",
    ">=": "<",
    "=": "!=",
    "!=": "=",
    "in": "not in",
    "like": "not like",
    "ilike": "not ilike",
    "not in": "in",
    "not like": "like",
    "not ilike": "ilike",
    "any": "not any",
    "not any": "any",
}
TRUE_LEAF = (1, "=", 1)
FALSE_LEAF = (0, "=", 1)


class _ProtectedDomain(tuple):
    """A constant domain that compares equal to the list of its terms and is never changed in place."""

    __slots__ = ()
    __hash__ = None

    def __eq__(self, other):
        return list(self).__eq__(other)

    def __add__(self, other):
        return tuple(self) + tuple(other) if isinstance(other, (list, tuple)) else NotImplemented

    def __radd__(self, other):
        return tuple(other) + tuple(self) if isinstance(other, (list, tuple)) else NotImplemented

    def copy(self):
        return list(self)


TRUE_DOMAIN = _ProtectedDomain([TRUE_LEAF])
FALSE_DOMAIN = _ProtectedDomain([FALSE_LEAF])


def normalize_domain(domain):
    """`domain` with its implicit "&" written out, its terms as tuples: normalized domains combine as single terms."""
    assert isinstance(domain, (list, tuple)), "A domain to normalize is a list or tuple of terms"
    if not domain:
        return [TRUE_LEAF]
    result = []
    expected = 1
    op_arity = {NOT_OPERATOR: 1, AND_OPERATOR: 2, OR_OPERATOR: 2}
    for token in domain:
        if expected == 0:
            # More terms than expected, as in [A, B]: an "&" in front.
            result[0:0] = [AND_OPERATOR]
            expected = 1
        if isinstance(token, (list, tuple)):
            expected -= 1
            if len(token) == 3 and token[1] in ("any", "not any"):
                token = (token[0], token[1], normalize_domain(token[2]))
            else:
                token = tuple(token)
        else:
            expected += op_arity.get(token, 0) - 1
        result.append(token)
    if expected:
        msg = f"Domain {domain} is syntactically not correct."
        raise ValueError(msg)
    return result


def combine(operator, unit, zero, domains):
    """The normalized domain of `domains` joined by the binary `operator`, whose identity is `unit` and whose
    absorbing element is `zero`."""
    result = []
    count = 0
    for domain in domains:
        domain = normalize_domain(domain)
        if domain == unit:
            continue
        if domain == zero:
            return zero
        result += domain
        count += 1
    result = [operator] * (count - 1) + result
    return result or unit


def AND(domains):
    """The domain of all `domains`."""
    return combine(AND_OPERATOR, [TRUE_LEAF], [FALSE_LEAF], domains)


def OR(domains):
    """The domain of any of `domains`."""
    return combine(OR_OPERATOR, [FALSE_LEAF], [TRUE_LEAF], domains)


def distribute_not(domain):
    """A normalized domain with each "!" pushed into the terms it negates, "&" and "|" swapped under it: a term on
    a field of the model's own takes the negated operator, any other keeps its "!"."""
    result = []
    stack = [False]
    for token in domain:
        negate = stack.pop()
        if is_leaf(token):
            if negate:
                left, operator, right = token
                if operator in TERM_OPERATORS_NEGATION and (isinstance(left, int) or "." not in left):
                    if token in (TRUE_LEAF, FALSE_LEAF):
                        result.append(FALSE_LEAF if token == TRUE_LEAF else TRUE_LEAF)
                    else:
                        result.append((left, TERM_OPERATORS_NEGATION[operator], right))
                else:
                    result.append(NOT_OPERATOR)
                    result.append(token)
            else:
                result.append(token)
        elif token == NOT_OPERATOR:
            stack.append(not negate)
        elif token in DOMAIN_OPERATORS_NEGATION:
            result.append(DOMAIN_OPERATORS_NEGATION[token] if negate else token)
            stack.append(negate)
            stack.append(negate)
        else:
            result.append(token)
    return result


def normalize_leaf(element):
    """A term with its operator as Odoo reads it: in lowercase, "<>" as "!=", "in" a boolean as "=", "=" a list as
    "in"."""
    if not is_leaf(element):
        return element
    left, operator, right = element
    operator = operator.lower()
    if operator == "<>":
        operator = "!="
    if isinstance(right, bool) and operator in ("in", "not in"):
        operator = "=" if operator == "in" else "!="
    if isinstance(right, (list, tuple)) and operator in ("=", "!="):
        operator = "in" if operator == "=" else "not in"
    return left, operator, right


def is_leaf(element):
    """Whether `element` is a term: a list or tuple of a field path, an operator of TERM_OPERATORS (or "<>") and a
    value, or TRUE_LEAF or FALSE_LEAF."""
    return (
        isinstance(element, (tuple, list))
        and len(element) == 3
        and element[1] in (*TERM_OPERATORS, "<>")
        and ((isinstance(element[0], str) and bool(element[0])) or tuple(element) in (TRUE_LEAF, FALSE_LEAF))
    )
