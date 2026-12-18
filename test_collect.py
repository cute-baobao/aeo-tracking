import contextlib,io,json,tempfile,unittest
from pathlib import Path
import collect as c
class Test(unittest.TestCase):
    def test_resume(self):
        sent=[]
        def fake(key,body):
            sent.append(body)
            return {'status':'completed','id':str(len(sent)),'model':c.ENGINE,'output':[
                {'type':'web_search_call','action':{'sources':[{'url':'https://example.org'}]}},
                {'type':'message','role':'assistant','content':[{'type':'output_text','text':'fixture','annotations':[{'type':'url_citation','url':'https://example.org'}]}]}]},'fixture'
        with tempfile.TemporaryDirectory() as tmp,contextlib.redirect_stdout(io.StringIO()):
            base=Path(tmp)
            def run(n=None,retry=False,send=fake):
                return c.collect(base,c.questions(),n,retry,send,lambda:'fixture-secret')
            self.assertEqual(run(1),0)
            def outage(*args): raise TimeoutError
            self.assertEqual(run(1,send=outage),1)
            self.assertEqual(run(),1)
            self.assertEqual(len(sent),149)
            self.assertEqual(run(retry=True),0)
            self.assertEqual(run(),0)
            self.assertEqual(len(sent),150)
            self.assertEqual(len(list(base.glob('answers*/*/*.md'))),150)
            self.assertEqual(len(list(base.glob('raw/*.json'))),150)
            self.assertEqual(len(list(base.glob('citations/*.json'))),150)
            self.assertEqual(len((base/'index.csv').read_text().splitlines()),151)
            self.assertTrue(all('fixture-secret' not in f.read_text() for f in base.rglob('*') if f.is_file()))
            for q in c.questions():
                self.assertEqual(sum(b['input']==q['prompt'] for b in sent),3)
            self.assertTrue(all('previous_response_id' not in b and not b['store'] and not b['tools'][0]['external_web_access'] for b in sent))
if __name__=='__main__': unittest.main()
