// Local-only, in-memory mailbox for the optional Rust transport test.
// It cannot relay to another address. The private key never leaves this process.
package main

import (
	"bytes"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/json"
	"io"
	"log"
	"math/big"
	"net"
	"os"
	"time"

	"github.com/emersion/go-imap/v2"
	"github.com/emersion/go-imap/v2/imapserver"
	"github.com/emersion/go-imap/v2/imapserver/imapmemserver"
	"github.com/emersion/go-sasl"
	"github.com/emersion/go-smtp"
)

func must[T any](v T, err error) T {
	if err != nil {
		panic(err)
	}
	return v
}

func credentials() (*tls.Config, []byte) {
	rootKey := must(ecdsa.GenerateKey(elliptic.P256(), rand.Reader))
	root := &x509.Certificate{
		SerialNumber: big.NewInt(1), Subject: pkix.Name{CommonName: "Mellorin ephemeral test root"},
		IsCA: true, BasicConstraintsValid: true, KeyUsage: x509.KeyUsageCertSign,
		NotBefore: time.Now().Add(-time.Minute), NotAfter: time.Now().Add(time.Hour),
	}
	ca := must(x509.CreateCertificate(rand.Reader, root, root, &rootKey.PublicKey, rootKey))
	key := must(ecdsa.GenerateKey(elliptic.P256(), rand.Reader))
	leaf := &x509.Certificate{
		SerialNumber: big.NewInt(2), Subject: pkix.Name{CommonName: "imap.example.test"},
		DNSNames: []string{"imap.example.test", "smtp.example.test"}, KeyUsage: x509.KeyUsageDigitalSignature,
		ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth}, NotBefore: root.NotBefore, NotAfter: root.NotAfter,
	}
	der := must(x509.CreateCertificate(rand.Reader, leaf, root, &key.PublicKey, rootKey))
	cert := tls.Certificate{Certificate: [][]byte{der}, PrivateKey: key}
	return &tls.Config{Certificates: []tls.Certificate{cert}, MinVersion: tls.VersionTLS12}, ca
}

const addr = "reader@example.test"
const password = "fixture-for-loopback-only"

var user = imapmemserver.NewUser(addr, password)

type backend struct{}
type session struct {
	auth bool
	tls  bool
}

func (backend) NewSession(c *smtp.Conn) (smtp.Session, error) {
	_, tlsReady := c.TLSConnectionState()
	return &session{tls: tlsReady}, nil
}

func (s *session) AuthMechanisms() []string { return []string{sasl.Plain} }

func (s *session) Auth(mech string) (sasl.Server, error) {
	if !s.tls {
		return nil, smtp.ErrAuthRequired
	}
	return sasl.NewPlainServer(func(identity, username, pass string) error {
		if username != addr || pass != password {
			return smtp.ErrAuthFailed
		}
		s.auth = true
		log.Print("SMTP authentication accepted over TLS")
		return nil
	}), nil
}

func (s *session) Mail(from string, opts *smtp.MailOptions) error {
	if !s.auth || from != addr {
		return smtp.ErrAuthRequired
	}
	return nil
}

func (s *session) Rcpt(to string, opts *smtp.RcptOptions) error {
	if !s.auth || to != addr {
		return smtp.ErrAuthRequired
	}
	return nil
}

func (s *session) Data(r io.Reader) error {
	if !s.auth {
		return smtp.ErrAuthRequired
	}
	b, e := io.ReadAll(r)
	if e != nil {
		return e
	}
	_, e = user.Append("INBOX", bytes.NewReader(b), &imap.AppendOptions{})
	if e == nil {
		log.Printf("SMTP accepted %d bytes, delivered to memory-only IMAP INBOX", len(b))
	}
	return e
}

func (s *session) Reset() {}

func (s *session) Logout() error { return nil }

func listen() net.Listener { return must(net.Listen("tcp4", "127.0.0.1:0")) }

func main() {
	if e := user.Create("INBOX", &imap.CreateOptions{}); e != nil {
		panic(e)
	}
	seed := "From: Alex <alex@example.test>\r\nTo: reader@example.test\r\nReply-To: reader@example.test\r\nSubject: =?utf-8?B?0KLQtdGB0YI=?=\r\nMessage-ID: <local@example.test>\r\nDate: Sun, 20 Dec 2026 18:12:00 +0300\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<p>Could you review <b>my draft</b>?</p>\r\n"
	if _, e := user.Append("INBOX", bytes.NewReader([]byte(seed)), &imap.AppendOptions{}); e != nil {
		panic(e)
	}
	config, ca := credentials()
	im := imapmemserver.New()
	im.AddUser(user)
	srv := imapserver.New(&imapserver.Options{NewSession: func(c *imapserver.Conn) (imapserver.Session, *imapserver.GreetingData, error) {

		return im.NewSession(), nil, nil
	}})
	il := listen()
	go srv.Serve(tls.NewListener(il, config))
	out := smtp.NewServer(backend{})
	out.Domain = "smtp.example.test"
	out.TLSConfig = config
	out.ReadTimeout = 10 * time.Second
	out.WriteTimeout = 10 * time.Second
	out.MaxRecipients = 1
	sl := listen()
	st := listen()
	go out.Serve(tls.NewListener(sl, config))
	go out.Serve(st)
	if err := json.NewEncoder(os.Stdout).Encode(map[string]any{
		"imap":     il.Addr().(*net.TCPAddr).Port,
		"smtp":     sl.Addr().(*net.TCPAddr).Port,
		"starttls": st.Addr().(*net.TCPAddr).Port,
		"ca":       ca,
	}); err != nil {
		panic(err)
	}
	// Exit also on test panic or interruption.
	_, _ = io.Copy(io.Discard, os.Stdin)
}
