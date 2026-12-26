import argparse
import datetime
import os
import subprocess
from decimal import Decimal
from pathlib import Path
from threading import Thread

from fixture import FIXTURE_PASSWORD


def populate(database):
    from trytond.pool import Pool
    from trytond.transaction import Transaction, TransactionError

    Pool.start()
    pool = Pool(database)
    pool.init()
    # Table locks are only granted when a new transaction asks for them up front.
    extras = {}
    while True:
        with Transaction().start(database, 0, **extras) as transaction:
            try:
                create_data(pool, transaction)
            except TransactionError as exception:
                transaction.rollback()
                exception.fix(extras)
                continue
        break


def create_data(pool, transaction):
    Currency = pool.get("currency.currency")
    Party = pool.get("party.party")
    Company = pool.get("company.company")
    User = pool.get("res.user")
    Group = pool.get("res.group")

    euro, = Currency.create([{
        "name": "Euro", "symbol": "€", "code": "EUR",
        "rates": [("create", [{"date": datetime.date(2000, 1, 1), "rate": Decimal(1)}])],
    }])
    company_party, = Party.create([{"name": "Sao Handels GmbH"}])
    company, = Company.create([{"party": company_party.id, "currency": euro.id}])
    demo, = User.search([("login", "=", "demo")])
    admin, = User.search([("login", "=", "admin")])
    User.write([admin, demo], {
        "companies": [("add", [company.id])],
        "company": company.id,
        "groups": [("add", [g.id for g in Group.search([])])],
    })

    with transaction.set_context(company=company.id):
        create_accounting(pool, company)
        create_master_data(pool)


def create_accounting(pool, company):
    ModelData = pool.get("ir.model.data")
    Account = pool.get("account.account")
    CreateChart = pool.get("account.create_chart", type="wizard")
    FiscalYear = pool.get("account.fiscalyear")
    Sequence = pool.get("ir.sequence.strict")
    SequenceType = pool.get("ir.sequence.type")
    PaymentTerm = pool.get("account.invoice.payment_term")
    AccountConfiguration = pool.get("account.configuration")

    template = ModelData.get_id("account", "account_template_root_en")
    session, _, _ = CreateChart.create()
    CreateChart.execute(session, {
        "account": {"company": company.id, "account_template": template},
    }, "create_account")

    def account(kind):
        record, = Account.search([
            (f"type.{kind}", "=", True), ("party_required", "=", True),
            ("company", "=", company.id),
        ], limit=1)
        return record

    configuration = AccountConfiguration(1)
    configuration.default_account_receivable = account("receivable")
    configuration.default_account_payable = account("payable")

    def sequence(type_name):
        sequence_type, = SequenceType.search([("name", "=", type_name)])
        record, = Sequence.create([{
            "name": type_name, "sequence_type": sequence_type.id, "company": company.id,
        }])
        return record.id

    today = datetime.date.today()
    invoice_sequence = sequence("Invoice")
    fiscalyear, = FiscalYear.create([{
        "name": str(today.year),
        "start_date": today.replace(month=1, day=1),
        "end_date": today.replace(month=12, day=31),
        "company": company.id,
        "move_sequence": sequence("Account Move"),
        "invoice_sequences": [("create", [{
            "company": company.id,
            "out_invoice_sequence": invoice_sequence,
            "out_credit_note_sequence": invoice_sequence,
            "in_invoice_sequence": invoice_sequence,
            "in_credit_note_sequence": invoice_sequence,
        }])],
    }])
    FiscalYear.create_period([fiscalyear])

    term, = PaymentTerm.create([{
        "name": "Sofort", "lines": [("create", [{"type": "remainder"}])],
    }])
    configuration.default_customer_payment_term = term
    configuration.save()


def create_master_data(pool):
    Account = pool.get("account.account")
    Category = pool.get("product.category")
    Template = pool.get("product.template")
    Uom = pool.get("product.uom")
    Party = pool.get("party.party")

    revenue, = Account.search(
        [("type.revenue", "=", True), ("closed", "!=", True)], limit=1)
    expense, = Account.search(
        [("type.expense", "=", True), ("closed", "!=", True)], limit=1)
    category, = Category.create([{
        "name": "Handelsware", "accounting": True,
        "account_revenue": revenue.id, "account_expense": expense.id,
    }])
    unit, = Uom.search([("symbol", "=", "u")])
    Template.create([{
        "name": name,
        "type": "goods",
        "default_uom": unit.id,
        "salable": True,
        "sale_uom": unit.id,
        "list_price": Decimal(price),
        "account_category": category.id,
        "products": [("create", [{}])],
    } for name, price in [
        ("Schreibtisch Eiche", "450"),
        ("Stuhl Ergo", "180"),
        ("Stuhl Basis", "90"),
        ("Monitorarm Duo", "75"),
    ]])
    Party.create([{"name": "Musterkunde AG", "addresses": [("create", [{}])]}])


def test(database):
    from trytond.pool import Pool
    from trytond.wsgi import app
    from werkzeug.serving import make_server

    Pool.start()
    Pool(database).init()
    root = Path(__file__).resolve().parents[2]
    with make_server("127.0.0.1", 0, app, threaded=True) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            subprocess.run(
                ["npx", "playwright", "test", "-c", "playwright.sales.config.ts"],
                cwd=root, check=True, timeout=600, env={
                    **os.environ,
                    "SAO_E2E_URL": f"http://127.0.0.1:{server.server_port}",
                    "SAO_E2E_DATABASE": database,
                    "SAO_E2E_PASSWORD": FIXTURE_PASSWORD,
                })
        finally:
            server.shutdown()
            thread.join()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=["populate", "test"])
    parser.add_argument("database")
    args = parser.parse_args()
    {"populate": populate, "test": test}[args.command](args.database)


if __name__ == "__main__":
    main()
