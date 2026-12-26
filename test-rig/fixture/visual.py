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
    extras = {}
    while True:
        with Transaction().start(database, 0, **extras) as transaction:
            try:
                create_documents(pool, transaction)
            except TransactionError as exception:
                transaction.rollback()
                exception.fix(extras)
                continue
        break


def create_documents(pool, transaction):
    Account = pool.get("account.account")
    Company = pool.get("company.company")
    Invoice = pool.get("account.invoice")
    Location = pool.get("stock.location")
    Party = pool.get("party.party")
    PaymentTerm = pool.get("account.invoice.payment_term")
    ProductTemplate = pool.get("product.template")
    Sale = pool.get("sale.sale")
    Uom = pool.get("product.uom")

    company, = Company.search([], limit=1)
    currency = company.currency
    customer, = Party.search([("name", "=", "Musterkunde AG")], limit=1)
    customers = [customer]
    for name, street in [
        ("Alpha Kundenservice GmbH", "Alpenstraße 12"),
        ("Bäcker & Sohn KG", "Backergasse 4"),
    ]:
        party, = Party.create([{
            "name": name,
            "addresses": [("create", [{"street": street, "city": "Berlin"}])],
        }])
        customers.append(party)

    def account(kind):
        record, = Account.search([
            (f"type.{kind}", "=", True), ("closed", "!=", True),
            ("company", "=", company.id),
        ], limit=1)
        return record

    receivable = account("receivable")
    revenue = account("revenue")
    unit, = Uom.search([("symbol", "=", "u")], limit=1)
    warehouse, = Location.search([("type", "=", "warehouse")], limit=1)
    payment_term, = PaymentTerm.search([("name", "=", "Sofort")], limit=1)

    def product(name):
        template, = ProductTemplate.search([("name", "=", name)], limit=1)
        return template.products[0]

    products = {
        name: product(name)
        for name in ["Schreibtisch Eiche", "Stuhl Ergo", "Monitorarm Duo"]
    }

    sale_rows = [
        (customers[0], datetime.date(2024, 1, 16), "VB-S-001", [
            ("Stuhl Ergo", 4, "180"),
            ("Schreibtisch Eiche", 1, "450"),
        ]),
        (customers[1], datetime.date(2024, 1, 18), "VB-S-002", [
            ("Monitorarm Duo", 6, "75"),
        ]),
        (customers[2], datetime.date(2024, 1, 22), "VB-S-003", [
            ("Stuhl Ergo", 2, "180"),
            ("Monitorarm Duo", 2, "75"),
        ]),
    ]
    with transaction.set_context(company=company.id):
        for party, sale_date, reference, lines in sale_rows:
            address = party.addresses[0]
            Sale.create([{
                "company": company.id,
                "party": party.id,
                "invoice_address": address.id,
                "shipment_address": address.id,
                "warehouse": warehouse.id,
                "currency": currency.id,
                "sale_date": sale_date,
                "quotation_date": sale_date,
                "reference": reference,
                "description": f"Visual baseline {reference}",
                "lines": [("create", [{
                    "type": "line",
                    "product": products[name].id,
                    "quantity": quantity,
                    "unit": unit.id,
                    "unit_price": Decimal(price),
                } for name, quantity, price in lines])],
            }])

        invoice_lines = [
            ("Stuhl Ergo", 4, "180"),
            ("Schreibtisch Eiche", 1, "450"),
            ("Monitorarm Duo", 2, "75"),
        ]
        Invoice.create([{
            "company": company.id,
            "type": "out",
            "party": customer.id,
            "invoice_address": customer.addresses[0].id,
            "currency": currency.id,
            "account": receivable.id,
            "payment_term": payment_term.id,
            "invoice_date": datetime.date(2024, 1, 24),
            "reference": "VB-2024-001",
            "description": "Visual baseline customer invoice",
            "lines": [("create", [{
                "company": company.id,
                "currency": currency.id,
                "invoice_type": "out",
                "party": customer.id,
                "type": "line",
                "product": products[name].id,
                "quantity": quantity,
                "unit": unit.id,
                "unit_price": Decimal(price),
                "account": revenue.id,
                "description": name,
            } for name, quantity, price in invoice_lines])],
        }])


def test(database, playwright_args):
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
                [
                    "npx", "playwright", "test", "-c", "playwright.e2e.config.ts",
                    "visual-baseline.pw.ts", *playwright_args,
                ],
                cwd=root, check=True, timeout=240, env={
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
    parser.add_argument("playwright_args", nargs="*")
    args, playwright_args = parser.parse_known_args()
    if args.command == "populate":
        populate(args.database)
    else:
        test(args.database, [*args.playwright_args, *playwright_args])


if __name__ == "__main__":
    main()
