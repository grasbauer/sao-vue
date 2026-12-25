import argparse
import base64
import json
import os
import socketserver
import sqlite3
import subprocess
from contextlib import closing
from email import policy
from email.parser import BytesParser
from http.cookiejar import CookieJar
from pathlib import Path
from tempfile import NamedTemporaryFile
from threading import Lock, Thread
from urllib.request import HTTPCookieProcessor, Request, build_opener

FIXTURE_PASSWORD = "sao-fixture-only"
GROUP_NAME = "Sao Fixture"
MUTATED_GROUP_NAME = "Sao Fixture Modified"
EMAIL_TO = "fixture-to@example.org"
EMAIL_CC = "fixture-cc@example.org"
EMAIL_BCC = "fixture-bcc@example.org"
EMAIL_ATTACHMENT_NAME = "seed-note.txt"
EMAIL_ATTACHMENT_CONTENT = b"Sao fixture attachment\n"
EMAIL_UPLOAD_NAME = "fixture-upload.txt"
EMAIL_UPLOAD_CONTENT = b"fixture upload\n"
AVATAR_JPEG = base64.b64decode(
    "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/2wBDAQMDAwQDBAgEBAgQCwkLEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBD/wAARCAAgACADAREAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFgEBAQEAAAAAAAAAAAAAAAAAAAUI/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AlG2EcAAAAAAAAAAAAAAB/9k="
)


def smtp_address(line):
    value = line.decode("utf-8", "replace").split(":", 1)[-1].strip()
    if value.startswith("<") and value.endswith(">"):
        value = value[1:-1]
    return value


class SMTPHandler(socketserver.StreamRequestHandler):

    def handle(self):
        self.wfile.write(b"220 sao-fixture SMTP\r\n")
        mail_from = None
        recipients = []
        collecting = False
        lines = []
        while True:
            line = self.rfile.readline()
            if not line:
                break
            if collecting:
                if line in {b".\r\n", b".\n"}:
                    with self.server.lock:
                        self.server.messages.append((mail_from, tuple(recipients), b"".join(lines)))
                    self.wfile.write(b"250 OK\r\n")
                    collecting = False
                    lines = []
                else:
                    lines.append(line[1:] if line.startswith(b"..") else line)
                continue
            command = line.split(None, 1)[0].split(b":", 1)[0].upper()
            if command in {b"EHLO", b"HELO"}:
                self.wfile.write(b"250 sao-fixture\r\n")
            elif command == b"MAIL":
                mail_from = smtp_address(line)
                recipients = []
                self.wfile.write(b"250 OK\r\n")
            elif command == b"RCPT":
                recipients.append(smtp_address(line))
                self.wfile.write(b"250 OK\r\n")
            elif command == b"DATA":
                if not recipients:
                    self.wfile.write(b"503 Need RCPT first\r\n")
                else:
                    self.wfile.write(b"354 End data with <CR><LF>.<CR><LF>\r\n")
                    collecting = True
            elif command == b"RSET":
                mail_from = None
                recipients = []
                self.wfile.write(b"250 OK\r\n")
            elif command == b"NOOP":
                self.wfile.write(b"250 OK\r\n")
            elif command == b"QUIT":
                self.wfile.write(b"221 Bye\r\n")
                break
            else:
                self.wfile.write(b"502 Command not implemented\r\n")


class MailSink(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True

    def __init__(self):
        self.messages = []
        self.lock = Lock()
        super().__init__(("127.0.0.1", 0), SMTPHandler)

    def snapshot(self):
        with self.lock:
            return list(self.messages)


def prepare_seed():
    Path(os.environ["TRYTONPASSFILE"]).write_text(FIXTURE_PASSWORD + "\n")
    (Path(os.environ["TRYTOND_DATABASE__PATH"]) / "seed.sqlite").touch()


def populate_seed():
    from trytond.pool import Pool
    from trytond.transaction import Transaction

    Pool.start()
    pool = Pool("seed")
    pool.init()
    with Transaction().start("seed", 0):
        Group = pool.get("res.group")
        User = pool.get("res.user")
        parent, = Group.create([{"name": GROUP_NAME}])
        child, = Group.create([{"name": "Sao Fixture Child", "parent": parent.id}])
        demo, = User.create([{
            "name": "Sao Demo User",
            "login": "demo",
            "password": FIXTURE_PASSWORD,
            "email": "demo@example.org",
            "groups": [("add", [child.id])],
        }])
        admin, = User.search([("login", "=", "admin")], limit=1)
        User.write([admin, demo], {"avatar": AVATAR_JPEG})

        ActionKeyword = pool.get("ir.action.keyword")
        ActionReport = pool.get("ir.action.report")
        Attachment = pool.get("ir.attachment")
        EmailTemplate = pool.get("ir.email.template")
        Model = pool.get("ir.model")
        model, = Model.search([("name", "=", "res.group")], limit=1)
        report, = ActionReport.create([{
            "name": "Sao Fixture Report",
            "model": "res.group",
            "report_name": "sao.fixture.report",
            "report_content_custom": b"Sao fixture report for ${record.name}\n",
            "template_extension": "txt",
        }])
        ActionKeyword.create([{
            "keyword": "form_print",
            "model": "res.group,-1",
            "action": report.action.id,
        }])
        Attachment.create([{
            "name": EMAIL_ATTACHMENT_NAME,
            "type": "data",
            "resource": f"res.group,{parent.id}",
            "data": EMAIL_ATTACHMENT_CONTENT,
        }])
        EmailTemplate.create([{
            "model": model.id,
            "name": "Sao Fixture Email",
            "recipients_pyson": json.dumps([EMAIL_TO]),
            "recipients_secondary_pyson": json.dumps([EMAIL_CC]),
            "recipients_hidden_pyson": json.dumps([EMAIL_BCC]),
            "subject": "Sao fixture subject for ${record.name}",
            "body": "<p>Sao fixture body for ${record.name}</p>",
            "reports": [("add", [report.id])],
        }])


def copy_database(source, destination):
    for suffix in ("-journal", "-wal", "-shm"):
        if Path(f"{destination}{suffix}").exists():
            raise RuntimeError(f"Stop Tryton before restoring {destination}")
    with NamedTemporaryFile(dir=destination.parent, delete=False) as temp:
        temporary = Path(temp.name)
    try:
        with (
            closing(sqlite3.connect(f"{source.as_uri()}?mode=ro", uri=True)) as original,
            closing(sqlite3.connect(temporary)) as copy,
        ):
            original.backup(copy)
            if copy.execute("PRAGMA journal_mode=DELETE").fetchone() != ("delete",):
                raise RuntimeError(f"Could not make a standalone SQLite copy of {source}")
            if copy.execute("PRAGMA quick_check").fetchall() != [("ok",)]:
                raise RuntimeError(f"SQLite integrity check failed for {source}")
        temporary.replace(destination)
    finally:
        temporary.unlink(missing_ok=True)


def probe(database, mode):
    from trytond.pool import Pool
    from trytond.wsgi import app
    from werkzeug.serving import make_server

    sink = None
    sink_thread = None
    if mode == "email":
        import trytond.config as config

        sink = MailSink()
        sink_thread = Thread(target=sink.serve_forever, daemon=True)
        sink_thread.start()
        config.set("email", "uri", f"smtp://127.0.0.1:{sink.server_address[1]}")
        config.set("email", "from", "sao-fixture@example.org")

    Pool.start()
    Pool(database).init()
    with make_server("127.0.0.1", 0, app) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            base_url = f"http://127.0.0.1:{server.server_port}"
            if mode in {"handshake", "csv", "email"}:
                script = Path(__file__).resolve().parents[2] / f".artifacts/fixture/client/{mode}.js"
                subprocess.run(
                    ["node", script, base_url, database, FIXTURE_PASSWORD],
                    check=True, timeout=30)
                if mode == "email":
                    check_email(sink.snapshot())
            elif mode == "production-smoke":
                root = Path(__file__).resolve().parents[2]
                revision = (root / "test-rig/tryton-revision").read_text().strip()
                subprocess.run(
                    [
                        "node",
                        str(root / "test-rig/deployment/production-smoke.mjs"),
                        "--dist", str(root / ".artifacts/fixture/production-dist"),
                        "--base", "/sao/",
                        "--backend", base_url,
                        "--database", database,
                        "--password", FIXTURE_PASSWORD,
                        "--revision", revision,
                        "--report", str(root / ".artifacts/fixture/production-smoke-report.json"),
                    ],
                    check=True, timeout=60)
            elif mode == "invoices":
                root = Path(__file__).resolve().parents[2]
                subprocess.run(
                    [
                        "node", str(root / "test-rig/fixture/invoices-e2e.mjs"),
                        str(root / ".artifacts/fixture/invoices-dist"),
                        base_url, database, FIXTURE_PASSWORD,
                    ],
                    check=True, timeout=120)
            else:
                check_rpc(f"{base_url}/{database}", mode == "mutate")
        finally:
            server.shutdown()
            thread.join()
    if sink is not None:
        sink.shutdown()
        sink.server_close()
        sink_thread.join()


def check_email(messages):
    assert len(messages) == 1, f"expected one email, got {len(messages)}"
    mail_from, recipients, raw = messages[0]
    assert mail_from
    assert set(recipients) == {EMAIL_TO, EMAIL_CC, EMAIL_BCC}

    message = BytesParser(policy=policy.default).parsebytes(raw)
    assert str(message["To"]) == EMAIL_TO
    assert str(message["Cc"]) == EMAIL_CC
    assert message["Bcc"] is None  # smtplib strips Bcc; the envelope check above covers it
    assert str(message["Subject"]) == "Sao fixture subject for Sao Fixture"

    html = "\n".join(
        part.get_content() for part in message.walk()
        if part.get_content_type() == "text/html")
    assert "Sao fixture body for Sao Fixture" in html

    attachments = {
        part.get_filename(): part.get_payload(decode=True) or b""
        for part in message.iter_attachments()
    }
    assert attachments[EMAIL_UPLOAD_NAME] == EMAIL_UPLOAD_CONTENT
    assert attachments[EMAIL_ATTACHMENT_NAME] == EMAIL_ATTACHMENT_CONTENT
    reports = [
        payload for filename, payload in attachments.items()
        if filename not in {EMAIL_UPLOAD_NAME, EMAIL_ATTACHMENT_NAME}
    ]
    assert len(reports) == 1, f"unexpected attachments: {sorted(attachments)}"
    assert b"Sao fixture report for Sao Fixture" in reports[0]


def check_rpc(base_url, mutate):
    client = build_opener(HTTPCookieProcessor(CookieJar()))

    def call(path, method, *params):
        data = json.dumps({"id": 1, "method": method, "params": params}).encode()
        req = Request(base_url + path, data, {"Content-Type": "application/json"})
        with client.open(req, timeout=15) as response:
            body = json.load(response)
        if "error" in body:
            raise RuntimeError(f"Tryton fixture RPC failed: {method}: {body['error']}")
        return body["result"]

    def find_groups(name):
        return call("/rpc/", "model.res.group.search_read",
                    [["name", "=", name]], 0, None, None, ["name"], {})

    call("/session/login", "common.db.login", "admin",
         {"password": FIXTURE_PASSWORD}, "en")
    [parent] = find_groups(GROUP_NAME)
    assert not find_groups(MUTATED_GROUP_NAME)
    if mutate:
        call("/rpc/", "model.res.group.write", [parent["id"]], {"name": MUTATED_GROUP_NAME}, {})
        assert find_groups(MUTATED_GROUP_NAME) == [{"id": parent["id"], "name": MUTATED_GROUP_NAME}]
        assert not find_groups(GROUP_NAME)


def main():
    parser = argparse.ArgumentParser()
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("prepare-seed")
    commands.add_parser("populate-seed")
    copy = commands.add_parser("copy")
    copy.add_argument("source", type=Path)
    copy.add_argument("destination", type=Path)
    check = commands.add_parser("probe")
    check.add_argument("database")
    check.add_argument("mode", nargs="?", choices=["mutate", "handshake", "csv", "email", "production-smoke", "invoices"])
    args = parser.parse_args()

    match args.command:
        case "prepare-seed":
            prepare_seed()
        case "populate-seed":
            populate_seed()
        case "copy":
            copy_database(args.source, args.destination)
        case "probe":
            probe(args.database, args.mode)


if __name__ == "__main__":
    main()
