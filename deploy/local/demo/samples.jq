# The demo's sample models: a small shop. Prints one object per model:
#   name, version
#   changeLevel, uniqueKeys    optional
#   workflows                  optional; without one, cyoda-go's default workflow is in charge
#   entities                   each {data, steps}: a step is the name of a transition, or fields to
#                              change by a save without one
# cyoda.sh sends them in this order. Run "jq -n -f samples.jq" to see what comes out.
# DemoOrder is not here: the browser tests count on it (cyoda.sh).

def simple($path; $operator; $value): {type: "simple", jsonPath: $path, operatorType: $operator, value: $value};
def manual($name; $next): {name: $name, next: $next, manual: true};
def automatic($name; $next): {name: $name, next: $next, manual: false};
def state(transitions): {transitions: [transitions]};

# What the diagram says when someone points at a state.
def descriptions: {
  NEW: "Just received; nothing has been checked yet.",
  VALIDATED: "The total is above zero. Orders below 300 go on by themselves; larger ones wait for a person.",
  APPROVED: "Cleared for shipping. It can still be cancelled.",
  SHIPPED: "Handed to the carrier.",
  IN_TRANSIT: "On its way to the customer.",
  DELIVERED: "The customer has the goods.",
  RETURNED: "The goods came back.",
  REJECTED: "A person declined the order.",
  CANCELLED: "Stopped before it was shipped.",
  DRAFT: "Being prepared; the customer has not seen it.",
  OVERDUE: "Not paid in full after 30 days.",
  PAID: "Nothing is left to pay.",
  WRITTEN_OFF: "No payment is expected any more.",
  VOID: "Withdrawn and no longer valid.",
  PROSPECT: "A first contact, not verified yet.",
  ACTIVE: "Verified, and allowed to order.",
  SUSPENDED: "No new orders until it is reinstated.",
  CLOSED: "The account has ended."
};
def described: with_entries(descriptions[.key] as $text
  | if $text then .value.annotations = {displayName: (.key | gsub("_"; " ") | .[:1] + (.[1:] | ascii_downcase)), description: $text} else . end);
def workflow($name; $desc; $initial; states):
  {version: "1.5", name: $name, desc: $desc, initialState: $initial, active: true, states: (states | described)};
def money: . * 100 | round / 100;

def customers: [
  ["C-101", "Alder & Finch", "Leeds", "GB"], ["C-102", "Bergmann Werkzeuge", "Kassel", "DE"],
  ["C-103", "Casa Lindo", "Valencia", "ES"], ["C-104", "Dunmore Garden Centre", "Cork", "IE"],
  ["C-105", "Ekholm Interior", "Uppsala", "SE"], ["C-106", "Fournier et Filles", "Lyon", "FR"],
  ["C-107", "Granary Kitchens", "Bristol", "GB"], ["C-108", "Hollander Bikes", "Utrecht", "NL"],
  ["C-109", "Isola Hotels", "Bari", "IT"], ["C-110", "Juniper Studio", "Bergen", "NO"],
  ["C-111", "Kestrel Outdoor", "Inverness", "GB"], ["C-112", "Lakeside School", "Zug", "CH"]
] | map({customerNo: .[0], name: .[1], city: .[2], country: .[3]});

def products: [
  ["P-10", "Desk lamp", "lighting", 39.95, 120], ["P-11", "Floor lamp", "lighting", 129.5, 18],
  ["P-20", "Oak shelf", "furniture", 84, 42], ["P-21", "Writing desk", "furniture", 349, 7],
  ["P-22", "Stool", "furniture", 45.25, 0], ["P-30", "Wool blanket", "textiles", 62.75, 64],
  ["P-31", "Linen curtain", "textiles", 54.9, 31], ["P-40", "Teapot", "kitchen", 28.6, 205]
] | map({sku: .[0], name: .[1], category: .[2], price: .[3], stock: .[4]});

def pick($list; $n): $list[$n % ($list | length)];

# The number $n of the orders, always the same.
def order($n):
  pick(customers; $n * 5) as $customer
  | [range(1 + $n % 3) | pick(products; $n + . * 3) + {quantity: (1 + ($n + .) % 4)}] as $items
  | {
      orderNo: "SO-\(2000 + $n)",
      placedAt: (1796115600 + $n * 40271 | todate),
      customer: ($customer | {customerNo, name, address: {city, country}}),
      lines: ($items | map({sku, name, quantity, price})),
      currency: "EUR",
      total: ($items | map(.quantity * .price) | add | money),
      expedited: ($n % 8 == 3),
      note: (if $n % 5 == 0 then "Deliver to the back door" else null end)
    };

def fulfilment_states: {
  NEW: state(automatic("validate"; "VALIDATED") + {criterion: simple("$.total"; "GREATER_THAN"; 0)}),
  VALIDATED: state(
    automatic("auto_approve"; "APPROVED") + {criterion: simple("$.total"; "LESS_THAN"; 300)},
    manual("approve"; "APPROVED"), manual("reject"; "REJECTED")),
  APPROVED: state(manual("ship"; "SHIPPED"), manual("cancel"; "CANCELLED")),
  SHIPPED: state(automatic("notify"; "IN_TRANSIT")),
  IN_TRANSIT: state(manual("deliver"; "DELIVERED"), manual("return"; "RETURNED")),
  DELIVERED: state(manual("return"; "RETURNED")),
  RETURNED: state(empty), REJECTED: state(empty), CANCELLED: state(empty)
};

# How far each order goes. Small ones are approved by themselves, large ones by hand; expedited ones have a
# workflow of their own.
def order_steps($order; $n):
  if $order.expedited then pick([["deliver"], [], [{note: "Call before delivery"}, "deliver"]]; $n / 8 | floor)
  else
    (if $order.total < 300 then [] else pick([["approve"], [], ["approve"], ["reject"]]; $n / 3 | floor) end) as $approval
    | if $order.total >= 300 and $approval != ["approve"] then $approval
      else $approval + pick([
        ["ship", "deliver"], [], ["ship"], [{note: "Leave with the neighbour"}, "ship", "deliver"],
        ["cancel"], ["ship", {note: "Held at customs"}, {note: "Released by customs"}], ["ship", "deliver", "return"]
      ]; $n)
      end
  end;

# --- the models ------------------------------------------------------------

# A unique key, and a workflow that goes in circles.
{
  name: "Customer", version: 1,
  changeLevel: "STRUCTURAL",
  uniqueKeys: [{id: "by-email", fields: ["$.email"]}],
  workflows: [workflow("onboarding"; "From the first contact to a closed account"; "PROSPECT"; {
    PROSPECT: state(manual("verify"; "ACTIVE"), manual("decline"; "CLOSED")),
    ACTIVE: state(manual("suspend"; "SUSPENDED"), manual("close"; "CLOSED")),
    SUSPENDED: state(manual("reinstate"; "ACTIVE"), manual("close"; "CLOSED")),
    CLOSED: state(empty)
  })],
  entities: [customers | to_entries[] | .key as $n | .value | {
    data: {
      customerNo, name, email: "office@\(.customerNo | ascii_downcase).example.com",
      phone: (if $n % 3 == 0 then null else "+00 555 01\($n + 10)" end),
      address: {city, country}, creditLimit: (1000 + $n * 250), tags: (["wholesale", "newsletter", "priority"][:$n % 4])
    },
    steps: pick([["verify"], ["verify", {creditLimit: 5000}], [], ["verify", "suspend"], ["verify", "suspend", "reinstate"], ["verify", "close"]]; $n)
  }]
},
# No workflow of its own.
{
  name: "Product", version: 1,
  entities: [products[] | {data: (. + {active: (.stock > 0)}), steps: (if .stock == 0 then [{stock: 12, active: true}, {stock: 0, active: false}] else [] end)}]
},
# An older version of a model.
{
  name: "Order", version: 1,
  workflows: [workflow("orders"; "How orders were handled before version 2"; "OPEN"; {
    OPEN: state(manual("ship"; "SHIPPED"), manual("cancel"; "CANCELLED")), SHIPPED: state(empty), CANCELLED: state(empty)
  })],
  entities: [range(6) as $n | order($n) | {
    data: {orderNo: "SO-\(1000 + $n)", customer: .customer.name, total},
    steps: (if $n == 4 then ["cancel"] else ["ship"] end)
  }]
},
# Several workflows, automatic steps and many entities.
{
  name: "Order", version: 2,
  changeLevel: "STRUCTURAL",
  uniqueKeys: [{id: "by-order-no", fields: ["$.orderNo"]}],
  workflows: [
    workflow("express"; "Expedited orders need no approval and leave at once"; "NEW"; {
      NEW: state(automatic("dispatch"; "IN_TRANSIT")),
      IN_TRANSIT: state(manual("deliver"; "DELIVERED"), manual("return"; "RETURNED")),
      DELIVERED: state(empty), RETURNED: state(empty)
    }) + {criterion: simple("$.expedited"; "EQUALS"; true)},
    workflow("fulfilment"; "All other orders; those below 300 are approved by themselves"; "NEW"; fulfilment_states),
    workflow("fulfilment-2025"; "The former workflow, kept but switched off"; "NEW"; {
      NEW: state(manual("ship"; "SHIPPED")), SHIPPED: state(empty)
    }) + {active: false}
  ],
  entities: [range(48) as $n | order($n) | {data: ., steps: order_steps(.; $n)}]
},
# A step that follows from a change of the data, and a scheduled one.
{
  name: "Invoice", version: 1,
  workflows: [workflow("billing"; "Settled by itself when nothing is left to pay; overdue after 30 days"; "DRAFT"; {
    DRAFT: state(manual("issue"; "OPEN"), manual("discard"; "VOID")),
    OPEN: state(
      automatic("settle"; "PAID") + {criterion: simple("$.balance"; "EQUALS"; 0)},
      automatic("mark_overdue"; "OVERDUE") + {schedule: {delayMs: 2592000000}},
      manual("void"; "VOID")),
    OVERDUE: state(automatic("settle"; "PAID") + {criterion: simple("$.balance"; "EQUALS"; 0)}, manual("write_off"; "WRITTEN_OFF")),
    PAID: state(empty), WRITTEN_OFF: state(empty), VOID: state(empty)
  })],
  entities: [range(18) as $n | order($n) | {
    data: {
      invoiceNo: "INV-\(500 + $n)", orderNo, customerNo: .customer.customerNo, amount: .total, balance: .total,
      dueOn: (1798794000 + $n * 86400 | todate | .[:10]), payments: []
    }
  } | .data.amount as $amount | .steps = pick([
      ["issue", {balance: 0, payments: [{on: "2026-12-20", amount: $amount, method: "transfer"}]}],
      ["issue"], [],
      ["issue",
       {balance: ($amount / 2 | money), payments: [{on: "2026-12-18", amount: ($amount - ($amount / 2 | money) | money), method: "card"}]},
       {balance: 0, payments: [{on: "2026-12-18", amount: ($amount - ($amount / 2 | money) | money), method: "card"}, {on: "2026-12-22", amount: ($amount / 2 | money), method: "transfer"}]}],
      ["issue", "void"]
    ]; $n)]
}
